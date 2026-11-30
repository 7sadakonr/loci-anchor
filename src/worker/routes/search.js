import { rankObservations } from '../lib/search-terms.js';

const SNIPPET_LEN = 80;
const NEIGHBOR_RADIUS = 2;
const MAX_RESULTS = 10;

function register(app) {
  app.get('/search', (ctx, res) => {
    const { db, url } = ctx;
    const projectSlug = url.searchParams.get('projectSlug');
    const q = (url.searchParams.get('q') || '').trim();
    const proj = db.prepare('SELECT * FROM projects WHERE slug=?').get(projectSlug);

    let ranked = [];
    if (proj && q) {
      const rows = db.prepare('SELECT * FROM observations WHERE project_id=?').all(proj.id);
      ranked = rankObservations(q, rows, MAX_RESULTS).map(({ id, file, text, kind, status, ts }) => ({
        id,
        file,
        text: text.slice(0, SNIPPET_LEN),
        kind,
        status,
        ts,
      }));
    }

    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(ranked));
  });

  app.get('/timeline', (ctx, res) => {
    const { db, url } = ctx;
    const id = Number(url.searchParams.get('id'));
    const target = db.prepare('SELECT * FROM observations WHERE id=?').get(id);

    let results = [];
    if (target) {
      const before = db
        .prepare('SELECT * FROM observations WHERE project_id=? AND ts<? ORDER BY ts DESC LIMIT ?')
        .all(target.project_id, target.ts, NEIGHBOR_RADIUS);
      const after = db
        .prepare('SELECT * FROM observations WHERE project_id=? AND ts>? ORDER BY ts ASC LIMIT ?')
        .all(target.project_id, target.ts, NEIGHBOR_RADIUS);
      results = [...before.reverse(), target, ...after];
    }

    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(results));
  });

  app.get('/observations', (ctx, res) => {
    const { db, url } = ctx;
    const ids = (url.searchParams.get('ids') || '')
      .split(',')
      .map((s) => Number(s.trim()))
      .filter((n) => Number.isInteger(n));

    // With projectSlug, ids belonging to other projects are left out.
    const projectSlug = url.searchParams.get('projectSlug');
    const proj = projectSlug ? db.prepare('SELECT id FROM projects WHERE slug=?').get(projectSlug) : null;

    const stmt = db.prepare('SELECT * FROM observations WHERE id=?');
    const rows = ids
      .map((id) => stmt.get(id))
      .filter((row) => row && (!projectSlug || row.project_id === proj?.id));

    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(rows));
  });
}

export { register };
