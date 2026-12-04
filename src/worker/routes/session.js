import { getOrCreateProject } from '../lib/project-scope.js';

export function register(app) {
  app.post('/session/open', (ctx, res) => {
    const { db, body } = ctx;
    const { projectSlug, sessionId } = body;
    const existing = db.prepare('SELECT id FROM sessions WHERE id=?').get(sessionId);
    if (!existing) {
      const proj = getOrCreateProject(db, projectSlug, body);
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
