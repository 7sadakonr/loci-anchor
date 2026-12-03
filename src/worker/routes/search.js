import { retrieve } from '../lib/retrieval.js';
import { ACTIVE } from '../lib/supersede.js';
import { scopeProjectId } from '../lib/project-scope.js';

const SNIPPET_LEN = 80;
const NEIGHBOR_RADIUS = 2;
const MAX_RESULTS = 10;

/** A memory the model asked to read in full has proved useful; the score says so. */
function countReads(db, rows) {
  const now = new Date().toISOString();
  const count = db.prepare('UPDATE observations SET use_count=use_count+1, last_used_at=? WHERE id=?');
  for (const id of new Set(rows.map((row) => row.id))) count.run(now, id);
}

function register(app) {
  app.get('/search', async (ctx, res) => {
    const { db, url, embedder } = ctx;
    const projectId = scopeProjectId(db, url.searchParams.get('projectSlug'));
    const q = (url.searchParams.get('q') || '').trim();

    let ranked = [];
    if (projectId !== null && q) {
      // Asked before the rows are read, so what is returned is current.
      const queryVector = await embedder?.embedQuery(q);
      const rows = db.prepare(`SELECT * FROM observations WHERE project_id=? AND ${ACTIVE}`).all(projectId);
      ranked = retrieve(db, { projectId, query: q, rows, limit: MAX_RESULTS, queryVector, model: embedder?.model }).map(({ id, file, text, kind, status, ts }) => ({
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
    const projectId = scopeProjectId(db, url.searchParams.get('projectSlug'));
    const id = Number(url.searchParams.get('id'));
    const target = db.prepare('SELECT * FROM observations WHERE id=? AND project_id=?').get(id, projectId);

    let results = [];
    if (target) {
      const before = db
        .prepare(`SELECT * FROM observations WHERE project_id=? AND ts<? AND ${ACTIVE} ORDER BY ts DESC LIMIT ?`)
        .all(target.project_id, target.ts, NEIGHBOR_RADIUS);
      const after = db
        .prepare(`SELECT * FROM observations WHERE project_id=? AND ts>? AND ${ACTIVE} ORDER BY ts ASC LIMIT ?`)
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

    // Ids belonging to other projects are left out.
    const projectId = scopeProjectId(db, url.searchParams.get('projectSlug'));
    const stmt = db.prepare('SELECT * FROM observations WHERE id=? AND project_id=?');
    const rows = ids.map((id) => stmt.get(id, projectId)).filter(Boolean);
    if (url.searchParams.get('reader') === 'mcp') countReads(db, rows);

    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(rows));
  });
}

export { register };
