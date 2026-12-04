import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { openDatabase } from './db.js';
import { FlushScheduler } from './flush-scheduler.js';
import { compressProject } from './compress.js';
import { summarizeSession } from './routes/summarize.js';
import { VERSION } from '../version.js';
import { TOKEN_HEADER } from '../hooks/lib/token.js';
import { isLoopbackHost, isPublicRequest, tokensMatch } from './lib/auth.js';
import { httpError } from './lib/http-error.js';
import { mergeProjectsOnce } from './lib/merge-projects.js';
import { LOG_PATH } from '../loci-dir.js';

const MAX_BODY_BYTES = 1024 * 1024;

// Minimal router so later tasks can register more routes against the same
// app without server.js growing a giant if/else chain. Each route module
// exports `register(app)`, and whatever assembles the real worker process
// (src/worker/main.js) imports and calls each module's `register`.
class App {
  constructor() {
    this.routes = [];
  }

  get(pattern, handler) {
    this.routes.push({ method: 'GET', pattern, handler });
  }

  post(pattern, handler) {
    this.routes.push({ method: 'POST', pattern, handler });
  }

  match(method, pathname) {
    return this.routes.find((r) => {
      if (r.method !== method) return false;
      return typeof r.pattern === 'string' ? r.pattern === pathname : r.pattern.test(pathname);
    });
  }
}

export function createApp() {
  const app = new App();
  app.get('/health', (ctx, res) => {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    // version and pid let a newer plugin find and replace an older worker.
    res.end(JSON.stringify({ ok: true, version: VERSION, pid: process.pid }));
  });
  return app;
}

function sendError(res, status, error) {
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ error }));
}

async function readJsonBody(req) {
  const chunks = [];
  let size = 0;
  // An oversized body is still read to the end, so the caller gets the answer.
  for await (const chunk of req) {
    size += chunk.length;
    if (size <= MAX_BODY_BYTES) chunks.push(chunk);
  }
  if (size > MAX_BODY_BYTES) throw httpError(413, 'body too large');
  if (size === 0) return {};
  let body;
  try {
    body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw httpError(400, 'invalid JSON');
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw httpError(400, 'body must be a JSON object');
  return body;
}

/**
 * Builds (but does not start listening) an http.Server backed by `app` and
 * `db`. `extraCtx` is merged into every route handler's ctx (e.g. a
 * `scheduler` for routes that want to record/force a flush).
 */
// Every request must name the loopback Host and, apart from the few public ones,
// carry the token. The two POST checks below are a second line against a browser
// tab: a plain HTML form can't send application/json, and a fetch from another
// site carries its own Origin.
function isLocalOrigin(origin, req) {
  try {
    const originUrl = new URL(origin);
    const host = req.headers.host || '';
    return `${originUrl.hostname}:${originUrl.port}` === host || originUrl.host === host;
  } catch {
    return false;
  }
}

export function buildServer(app, db, extraCtx = {}) {
  return http.createServer(async (req, res) => {
    if (!isLoopbackHost(req.headers.host)) return sendError(res, 403, 'bad host');
    if (req.method === 'POST') {
      const contentType = req.headers['content-type'] || '';
      if (!contentType.toLowerCase().startsWith('application/json')) {
        return sendError(res, 415, 'Content-Type must be application/json');
      }
      const origin = req.headers.origin;
      if (origin && !isLocalOrigin(origin, req)) return sendError(res, 403, 'cross-origin request rejected');
    }

    try {
      const url = new URL(req.url, 'http://localhost');
      if (!isPublicRequest(req.method, url.pathname) && !tokensMatch(extraCtx.token, req.headers[TOKEN_HEADER])) {
        return sendError(res, 403, 'missing or wrong token');
      }
      const route = app.match(req.method, url.pathname);
      if (!route) return sendError(res, 404, 'not found');
      const body = req.method === 'POST' ? await readJsonBody(req) : {};
      await route.handler({ db, url, body, headers: req.headers, ...extraCtx }, res);
    } catch (err) {
      sendError(res, err?.status || 500, String(err && err.message ? err.message : err));
    }
  });
}

function logMergeFailure(err) {
  try {
    fs.mkdirSync(path.dirname(LOG_PATH), { recursive: true });
    fs.appendFileSync(LOG_PATH, `${new Date().toISOString()} merge projects: ${err?.message || err}\n`);
  } catch {
    // nowhere to say it
  }
}

/**
 * Opens the database, builds the app (optionally extended via
 * `registerRoutes(app, db, scheduler)`), wires a FlushScheduler whose
 * `onFlush` compresses that project's raw_events (fire-and-forget — a
 * compression failure is logged by compressProject itself, never thrown
 * here), a second one that summarizes quiet sessions, and starts listening on `port`. With `pidFile`, writes this
 * process's PID there once the port is bound; with `embedder`, searches by
 * meaning too.
 */
export function startServer(port, dbPath, registerRoutes, { pidFile, token, embedder, home = os.homedir() } = {}) {
  const db = openDatabase(dbPath);
  const app = createApp();
  const scheduler = new FlushScheduler((projectId) => {
    compressProject(db, projectId).catch(() => {});
  });
  // Keyed by session: no event limit, so it fires only after a quiet period.
  const summaryScheduler = new FlushScheduler((sessionId) => summarizeSession(db, sessionId), {
    maxEvents: Infinity,
  });
  if (typeof registerRoutes === 'function') registerRoutes(app, db, scheduler);

  const server = buildServer(app, db, { scheduler, summaryScheduler, token, embedder });
  server._app = app;
  server._db = db;
  server._scheduler = scheduler;
  // Written only after a successful bind, so a duplicate spawn that loses the
  // port can never overwrite the running worker's PID.
  if (pidFile) server.once('listening', () => fs.writeFileSync(pidFile, String(process.pid)));
  // Only the worker that owns the port may rearrange the database. This runs
  // before the first request is handled; a failure leaves everything as it was.
  server.once('listening', () => {
    try {
      mergeProjectsOnce(db, dbPath, { home });
    } catch (err) {
      logMergeFailure(err);
    }
  });
  // Also only once the port is ours: a losing duplicate must not call the model.
  if (embedder) {
    server.once('listening', () => embedder.start(db));
    server.once('close', () => embedder.stop());
  }
  server.listen(port, '127.0.0.1');
  return server;
}
