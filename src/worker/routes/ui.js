import crypto from 'node:crypto';
import fs from 'node:fs';
import { retrieve } from '../lib/retrieval.js';
import { shownScore } from '../lib/score.js';
import { stateOf } from '../lib/memory-state.js';

const UI_DIR = new URL('../ui/', import.meta.url);
const DEFAULT_LIMIT = 100;
const MAX_LIMIT = 500;
const TICKET_TTL_MS = 60_000;
const MAX_TICKETS = 20;

// Only the page itself may load scripts and styles, and nothing may embed it.
const SECURITY_HEADERS = {
  'Content-Security-Policy': "default-src 'self'; frame-ancestors 'none'",
  'X-Content-Type-Options': 'nosniff',
  'Cache-Control': 'no-store',
};

const SCRIPTS = ['theme.js', 'app.js', 'projects.js', 'overview.js', 'memory.js', 'graph.js', 'history.js', 'habits.js', 'settings.js', 'live.js'];
const FILES = {
  ...Object.fromEntries(SCRIPTS.map((name) => [`/ui/${name}`, [name, 'text/javascript; charset=utf-8']])),
  '/ui/style.css': ['style.css', 'text/css; charset=utf-8'],
  '/ui/logo.svg': ['logo.svg', 'image/svg+xml'],
};

export function sendJson(res, body, status = 200) {
  res.writeHead(status, { 'Content-Type': 'application/json', ...SECURITY_HEADERS });
  res.end(JSON.stringify(body));
}

const readUi = (name) => fs.readFileSync(new URL(name, UI_DIR), 'utf8');

// `loci ui` puts a ticket, not the token, in the address it opens: it works once
// and expires soon, so a copy left in a terminal or browser history is useless.
function registerSignIn(app) {
  const tickets = new Map(); // ticket -> expiry
  const now = (ctx) => (ctx.now ?? Date.now)();

  app.post('/ui/ticket', (ctx, res) => {
    for (const [ticket, expires] of tickets) if (expires <= now(ctx)) tickets.delete(ticket);
    while (tickets.size >= MAX_TICKETS) tickets.delete(tickets.keys().next().value);
    const ticket = crypto.randomBytes(24).toString('hex');
    tickets.set(ticket, now(ctx) + TICKET_TTL_MS);
    sendJson(res, { ticket });
  });

  app.post('/ui/session', (ctx, res) => {
    const expires = tickets.get(ctx.body.ticket);
    tickets.delete(ctx.body.ticket);
    if (!expires || expires <= now(ctx)) return sendJson(res, { error: 'ticket expired or already used' }, 403);
    sendJson(res, { token: ctx.token });
  });
}

export function register(app) {
  registerSignIn(app);

  app.get('/', (ctx, res) => {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', ...SECURITY_HEADERS });
    res.end(readUi('index.html'));
  });

  for (const [route, [file, type]] of Object.entries(FILES)) {
    app.get(route, (ctx, res) => {
      res.writeHead(200, { 'Content-Type': type, ...SECURITY_HEADERS });
      res.end(readUi(file));
    });
  }

  app.get('/api/projects', ({ db }, res) => {
    const rows = db
      .prepare(
        `SELECT p.slug, p.path, p.git_remote AS gitRemote,
           (SELECT COUNT(*) FROM observations o WHERE o.project_id = p.id) AS observations,
           (SELECT MAX(o.ts) FROM observations o WHERE o.project_id = p.id) AS lastMemoryAt,
           (SELECT COUNT(*) FROM raw_events r WHERE r.project_id = p.id AND r.compressed = 0) AS pending
         FROM projects p ORDER BY lastMemoryAt DESC`
      )
      .all();
    sendJson(res, rows);
  });

  app.get('/api/observations', async (ctx, res) => {
    const { db, url, embedder } = ctx;
    const slug = url.searchParams.get('projectSlug');
    const kind = url.searchParams.get('kind');
    const q = (url.searchParams.get('q') || '').trim();
    const before = url.searchParams.get('before');
    const limit = Math.min(Math.max(Number(url.searchParams.get('limit')) || DEFAULT_LIMIT, 1), MAX_LIMIT);

    const proj = db.prepare('SELECT id FROM projects WHERE slug=?').get(slug);
    if (!proj) return sendJson(res, []);

    const queryVector = q ? await embedder?.embedQuery(q) : null;
    let rows = db
      .prepare(
        `SELECT id, ts, file, kind, status, source, text, plan_ref,
           superseded_by, superseded_reason, conflicts_with, importance, use_count, seen_count
         FROM observations WHERE project_id=? ORDER BY ts DESC, id DESC`
      )
      .all(proj.id);
    // Where each memory stands; one waiting on the developer brings the other side.
    const texts = new Map(rows.map((r) => [r.id, r.text]));
    const now = new Date((ctx.now ?? Date.now)());
    const described = (r) => {
      const state = stateOf(r);
      return { ...r, state, score: shownScore(r, now), ...(state === 'waiting' && { otherText: texts.get(r.conflicts_with) }) };
    };
    if (kind) rows = rows.filter((r) => r.kind === kind);
    if (before) rows = rows.filter((r) => r.ts < before);
    if (q) {
      // The search reads keywords too, so look them up for it.
      const withKeywords = db.prepare('SELECT keywords FROM observations WHERE id=?');
      const ranked = retrieve(db, {
        projectId: proj.id,
        query: q,
        rows: rows.map((r) => ({ ...r, keywords: withKeywords.get(r.id)?.keywords })),
        limit,
        queryVector,
        model: embedder?.model,
      });
      return sendJson(res, ranked.map(({ keywords, ...row }) => described(row)));
    }
    sendJson(res, rows.slice(0, limit).map(described));
  });

  app.get('/api/sessions', ({ db, url }, res) => {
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
