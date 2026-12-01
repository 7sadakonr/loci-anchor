import fs from 'node:fs';
import http from 'node:http';
import { openDatabase } from './db.js';
import { FlushScheduler } from './flush-scheduler.js';
import { compressProject } from './compress.js';
import { summarizeSession } from './routes/summarize.js';
import { VERSION } from '../version.js';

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

async function readJsonBody(req) {
  let raw = '';
  for await (const chunk of req) raw += chunk;
  if (!raw) return {};
  try {
    return JSON.parse(raw);
  } catch {
    return {};
  }
}

/**
 * Builds (but does not start listening) an http.Server backed by `app` and
 * `db`. `extraCtx` is merged into every route handler's ctx (e.g. a
 * `scheduler` for routes that want to record/force a flush).
 */
// The worker listens on 127.0.0.1 with no auth of its own, so a browser tab
// the user has open could otherwise POST to it directly — a classic
// CSRF-style attack against a local service, e.g. a plain HTML form
// targeting http://127.0.0.1:<port>/session/summarize. Forms can't send an
// application/json body, so requiring that content type blocks the
// simplest version of the attack; rejecting a cross-origin Origin header
// (when the browser sends one at all) blocks the fetch/XHR version too.
// Neither check applies to non-POST requests or to non-browser callers,
// which never send a browser-controlled Origin header in the first place.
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
    if (req.method === 'POST') {
      const contentType = req.headers['content-type'] || '';
      if (!contentType.toLowerCase().startsWith('application/json')) {
        res.writeHead(415, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Content-Type must be application/json' }));
        return;
      }
      const origin = req.headers.origin;
      if (origin && !isLocalOrigin(origin, req)) {
        res.writeHead(403, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'cross-origin request rejected' }));
        return;
      }
    }

    const url = new URL(req.url, 'http://localhost');
    const route = app.match(req.method, url.pathname);
    if (!route) {
      res.writeHead(404, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'not found' }));
      return;
    }
    try {
      const body = req.method === 'POST' ? await readJsonBody(req) : {};
      await route.handler({ db, url, body, headers: req.headers, ...extraCtx }, res);
    } catch (err) {
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: String(err && err.message ? err.message : err) }));
    }
  });
}

/**
 * Opens the database, builds the app (optionally extended via
 * `registerRoutes(app, db, scheduler)`), wires a FlushScheduler whose
 * `onFlush` compresses that project's raw_events (fire-and-forget — a
 * compression failure is logged by compressProject itself, never thrown
 * here), a second one that summarizes quiet sessions, and starts listening on `port`. With `pidFile`, writes this
 * process's PID there once the port is bound.
 */
export function startServer(port, dbPath, registerRoutes, { pidFile, token } = {}) {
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

  const server = buildServer(app, db, { scheduler, summaryScheduler, token });
  server._app = app;
  server._db = db;
  server._scheduler = scheduler;
  // Written only after a successful bind, so a duplicate spawn that loses the
  // port can never overwrite the running worker's PID.
  if (pidFile) server.once('listening', () => fs.writeFileSync(pidFile, String(process.pid)));
  server.listen(port, '127.0.0.1');
  return server;
}
