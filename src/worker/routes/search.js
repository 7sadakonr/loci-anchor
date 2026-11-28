const SNIPPET_LEN = 80;
const NEIGHBOR_RADIUS = 2;

function scoreObservation(terms, obs) {
  const haystack = `${obs.text} ${obs.file || ''}`.toLowerCase();
  let score = 0;
  for (const term of terms) {
    if (!term) continue;
    let idx = haystack.indexOf(term);
    while (idx !== -1) {
      score++;
      idx = haystack.indexOf(term, idx + term.length);
    }
  }
  return score;
}

function register(app) {
  app.get('/search', (ctx, res) => {
    const { db, url } = ctx;
    const projectSlug = url.searchParams.get('projectSlug');
    const q = (url.searchParams.get('q') || '').trim();
    const proj = db.prepare('SELECT * FROM projects WHERE slug=?').get(projectSlug);

    let ranked = [];
    if (proj && q) {
      const terms = q.toLowerCase().split(/\s+/).filter(Boolean);
      const rows = db.prepare('SELECT * FROM observations WHERE project_id=?').all(proj.id);
      ranked = rows
        .map((o) => ({ o, score: scoreObservation(terms, o) }))
        .filter((r) => r.score > 0)
        .sort((a, b) => b.score - a.score)
        .map((r) => ({
          id: r.o.id,
          file: r.o.file,
          text: r.o.text.length > SNIPPET_LEN ? r.o.text.slice(0, SNIPPET_LEN) : r.o.text,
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

    const stmt = db.prepare('SELECT * FROM observations WHERE id=?');
    const rows = ids.map((id) => stmt.get(id)).filter(Boolean);

    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(rows));
  });
}

export { register };
