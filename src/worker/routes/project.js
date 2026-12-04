import { scopeProjectId } from '../lib/project-scope.js';
import { sendJson } from './ui.js';

/**
 * Removes a project and everything recorded in it. What was learned about the
 * developer's habits is shared by every project, so it stays.
 */
function deleteProject(db, projectId) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const run = (sql) => Number(db.prepare(sql).run(projectId).changes);
    run('DELETE FROM signals WHERE session_id IN (SELECT id FROM sessions WHERE project_id=?)');
    const removed = {
      observations: run('DELETE FROM observations WHERE project_id=?'),
      sessions: run('DELETE FROM sessions WHERE project_id=?'),
      events: run('DELETE FROM raw_events WHERE project_id=?'),
    };
    run('DELETE FROM projects WHERE id=?');
    db.exec('COMMIT');
    return removed;
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

export function register(app) {
  app.post('/project/delete', (ctx, res) => {
    const projectId = scopeProjectId(ctx.db, ctx.body.projectSlug);
    sendJson(res, projectId === null ? { deleted: false } : { deleted: true, ...deleteProject(ctx.db, projectId) });
  });
}
