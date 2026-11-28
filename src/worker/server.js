import http from 'node:http';
import { openDatabase } from './db.js';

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
    res.end(JSON.stringify({ ok: true }));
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

/** Builds (but does not start listening) an http.Server backed by `app` and `db`. */
export function buildServer(app, db) {
  return http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    const route = app.match(req.method, url.pathname);
    if (!route) {
      res.writeHead(404, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'not found' }));
      return;
    }
    try {
      const body = req.method === 'POST' ? await readJsonBody(req) : {};
      await route.handler({ db, url, body }, res);
    } catch (err) {
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: String(err && err.message ? err.message : err) }));
    }
  });
}

/**
 * Opens the database, builds the app (optionally extended via
 * `registerRoutes(app, db)`), and starts listening on `port`.
 */
export function startServer(port, dbPath, registerRoutes) {
  const db = openDatabase(dbPath);
  const app = createApp();
  if (typeof registerRoutes === 'function') registerRoutes(app, db);

  const server = buildServer(app, db);
  server._app = app;
  server._db = db;
  server.listen(port);
  return server;
}
