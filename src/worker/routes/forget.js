import { scopeProjectId } from '../lib/project-scope.js';
import { releaseReferences } from '../lib/supersede.js';

function forget(db, id, projectId) {
  const row = db.prepare('SELECT id, superseded_by FROM observations WHERE id=? AND project_id=?').get(id, projectId);
  if (!row) return false;
  db.exec('BEGIN IMMEDIATE');
  try {
    releaseReferences(db, row);
    db.prepare('DELETE FROM observations WHERE id=?').run(row.id);
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
  return true;
}

export function register(app) {
  app.post('/forget', (ctx, res) => {
    const { db, body } = ctx;
    const projectId = scopeProjectId(db, body.projectSlug);
    const deleted = forget(db, Number(body.id), projectId);
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ deleted }));
  });
}
