import { scopeProjectId } from '../lib/project-scope.js';

export function register(app) {
  app.post('/forget', (ctx, res) => {
    const { db, body } = ctx;
    const projectId = scopeProjectId(db, body.projectSlug);
    const { changes } = db.prepare('DELETE FROM observations WHERE id=? AND project_id=?').run(Number(body.id), projectId);
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ deleted: changes > 0 }));
  });
}
