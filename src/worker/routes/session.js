function getOrCreateProject(db, slug) {
  let proj = db.prepare('SELECT * FROM projects WHERE slug=?').get(slug);
  if (!proj) {
    db.prepare('INSERT INTO projects (slug, path, git_remote) VALUES (?, NULL, NULL)').run(slug);
    proj = db.prepare('SELECT * FROM projects WHERE slug=?').get(slug);
  }
  return proj;
}

export function register(app) {
  app.post('/session/open', (ctx, res) => {
    const { db, body } = ctx;
    const { projectSlug, sessionId } = body;
    const existing = db.prepare('SELECT id FROM sessions WHERE id=?').get(sessionId);
    if (!existing) {
      const proj = getOrCreateProject(db, projectSlug);
      db.prepare('INSERT INTO sessions (id, project_id, started_at) VALUES (?, ?, ?)').run(
        sessionId,
        proj.id,
        new Date().toISOString()
      );
    }
    res.writeHead(204);
    res.end();
  });
}
