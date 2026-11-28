const MAX_OBSERVATIONS = 50;

export function register(app) {
  app.get('/context', (ctx, res) => {
    const { db, url } = ctx;
    const projectSlug = url.searchParams.get('projectSlug');
    const proj = db.prepare('SELECT * FROM projects WHERE slug=?').get(projectSlug);

    let observations = [];
    if (proj) {
      observations = db
        .prepare('SELECT * FROM observations WHERE project_id=? ORDER BY ts DESC LIMIT ?')
        .all(proj.id, MAX_OBSERVATIONS);
    }

    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ observations }));
  });
}
