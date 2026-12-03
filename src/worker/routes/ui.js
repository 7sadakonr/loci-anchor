import fs from 'node:fs';
import { rankObservations } from '../lib/search-terms.js';

const UI_DIR = new URL('../ui/', import.meta.url);
const DEFAULT_LIMIT = 100;
const MAX_LIMIT = 500;

// Only the page itself may load scripts and styles, and nothing may embed it.
const SECURITY_HEADERS = {
  'Content-Security-Policy': "default-src 'self'; frame-ancestors 'none'",
  'X-Content-Type-Options': 'nosniff',
  'Cache-Control': 'no-store',
};

const FILES = {
  '/ui/app.js': ['app.js', 'text/javascript; charset=utf-8'],
  '/ui/style.css': ['style.css', 'text/css; charset=utf-8'],
};

// The viewer shows everything Loci remembers, and the worker has no login, so
// a web page that rebinds its own domain to 127.0.0.1 must not be able to read
// it: only a Host that names the loopback address is served.
export function isLoopbackHost(host) {
  return /^(127\.0\.0\.1|localhost):\d+$/i.test(host || '');
}

function guarded(handler) {
  return (ctx, res) => {
    if (!isLoopbackHost(ctx.headers?.host)) {
      res.writeHead(403, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'bad host' }));
      return;
    }
    return handler(ctx, res);
  };
}

function sendJson(res, body) {
  res.writeHead(200, { 'Content-Type': 'application/json', ...SECURITY_HEADERS });
  res.end(JSON.stringify(body));
}

const readUi = (name) => fs.readFileSync(new URL(name, UI_DIR), 'utf8');

export function register(app) {
  const get = (path, handler) => app.get(path, guarded(handler));

  get('/', (ctx, res) => {
    // The token lets the page use the same write routes as the CLI. It is
    // embedded only for a loopback Host, so a rebinding page never receives it.
    const html = readUi('index.html').replace('__LOCI_TOKEN__', ctx.token || '');
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', ...SECURITY_HEADERS });
    res.end(html);
  });

  for (const [route, [file, type]] of Object.entries(FILES)) {
    get(route, (ctx, res) => {
      res.writeHead(200, { 'Content-Type': type, ...SECURITY_HEADERS });
      res.end(readUi(file));
    });
  }

  get('/api/projects', ({ db }, res) => {
    const rows = db
      .prepare(
        `SELECT p.slug, p.path,
           (SELECT COUNT(*) FROM observations o WHERE o.project_id = p.id) AS observations,
           (SELECT MAX(o.ts) FROM observations o WHERE o.project_id = p.id) AS lastMemoryAt,
           (SELECT COUNT(*) FROM raw_events r WHERE r.project_id = p.id AND r.compressed = 0) AS pending
         FROM projects p ORDER BY lastMemoryAt DESC`
      )
      .all();
    sendJson(res, rows);
  });

  get('/api/observations', ({ db, url }, res) => {
    const slug = url.searchParams.get('projectSlug');
    const kind = url.searchParams.get('kind');
    const q = (url.searchParams.get('q') || '').trim();
    const before = url.searchParams.get('before');
    const limit = Math.min(Math.max(Number(url.searchParams.get('limit')) || DEFAULT_LIMIT, 1), MAX_LIMIT);

    const proj = db.prepare('SELECT id FROM projects WHERE slug=?').get(slug);
    if (!proj) return sendJson(res, []);

    let rows = db
      .prepare('SELECT id, ts, file, kind, status, source, text, plan_ref FROM observations WHERE project_id=? ORDER BY ts DESC, id DESC')
      .all(proj.id);
    if (kind) rows = rows.filter((r) => r.kind === kind);
    if (before) rows = rows.filter((r) => r.ts < before);
    if (q) {
      // rankObservations reads keywords too, so look them up for the ranking.
      const withKeywords = db.prepare('SELECT keywords FROM observations WHERE id=?');
      const ranked = rankObservations(
        q,
        rows.map((r) => ({ ...r, keywords: withKeywords.get(r.id)?.keywords })),
        limit
      );
      return sendJson(res, ranked.map(({ keywords, ...row }) => row));
    }
    sendJson(res, rows.slice(0, limit));
  });

  get('/api/sessions', ({ db, url }, res) => {
    const proj = db.prepare('SELECT id FROM projects WHERE slug=?').get(url.searchParams.get('projectSlug'));
    if (!proj) return sendJson(res, []);
    sendJson(
      res,
      db
        .prepare('SELECT id, started_at, ended_at, summary FROM sessions WHERE project_id=? ORDER BY started_at DESC LIMIT 100')
        .all(proj.id)
    );
  });
}
