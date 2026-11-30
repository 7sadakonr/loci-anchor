import { idsMissingKeywords, refreshKeywords } from '../reindex.js';

export function register(app) {
  app.post('/reindex', (ctx, res) => {
    const { db, body } = ctx;
    const explicit = Array.isArray(body.ids);
    const ids = explicit ? body.ids.filter(Number.isInteger) : idsMissingKeywords(db);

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
