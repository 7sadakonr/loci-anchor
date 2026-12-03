import { idsMissingKeywords, refreshKeywords } from '../reindex.js';
import { scopeProjectId } from '../lib/project-scope.js';

function idsInProject(db, ids, projectId) {
  const owns = db.prepare('SELECT 1 FROM observations WHERE id=? AND project_id=?');
  return ids.filter((id) => Number.isInteger(id) && owns.get(id, projectId));
}

export function register(app) {
  app.post('/reindex', (ctx, res) => {
    const { db, body } = ctx;
    const explicit = Array.isArray(body.ids);
    // Without ids this fills gaps everywhere; naming memories needs their project.
    const ids = explicit ? idsInProject(db, body.ids, scopeProjectId(db, body.projectSlug)) : idsMissingKeywords(db);

    res.writeHead(202, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ pending: ids.length }));

    const task = refreshKeywords(db, ids, {
      runClaude: ctx.runClaude,
      logFailure: ctx.logFailure,
      onlyMissing: !explicit,
    });
    // Test-only seam, as in routes/summarize.js.
    if (Array.isArray(ctx.backgroundTasks)) ctx.backgroundTasks.push(task);
  });
}
