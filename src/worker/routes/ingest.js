function getOrCreateProject(db, slug) {
  let proj = db.prepare('SELECT * FROM projects WHERE slug=?').get(slug);
  if (!proj) {
    db.prepare('INSERT INTO projects (slug, path, git_remote) VALUES (?, NULL, NULL)').run(slug);
    proj = db.prepare('SELECT * FROM projects WHERE slug=?').get(slug);
  }
  return proj;
}

export function register(app) {
  app.post('/ingest', (ctx, res) => {
    const { db, body, scheduler } = ctx;
    const { projectSlug, sessionId, tool, payload } = body;
    const proj = getOrCreateProject(db, projectSlug);
    db.prepare(
      'INSERT INTO raw_events (project_id, session_id, ts, tool_name, payload, compressed) VALUES (?, ?, ?, ?, ?, 0)'
    ).run(proj.id, sessionId, new Date().toISOString(), tool, payload);
    scheduler?.recordEvent(proj.id);
    res.writeHead(204);
    res.end();
  });
}
