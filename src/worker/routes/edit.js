import { refreshKeywords } from '../reindex.js';

export function register(app) {
  app.post('/observations/edit', (ctx, res) => {
    const { db, body } = ctx;
    const text = typeof body.text === 'string' ? body.text.trim() : '';
    const row = db
      .prepare(
        `SELECT o.id, o.text FROM observations o JOIN projects p ON p.id = o.project_id
         WHERE o.id=? AND p.slug=?`
      )
      .get(Number(body.id), String(body.projectSlug));
    const updated = Boolean(row && text);
    // The old keywords stay until new ones arrive, so the note remains findable.
    if (updated) db.prepare('UPDATE observations SET text=?, title=NULL WHERE id=?').run(text, row.id);

    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(updated ? { updated, previous: row.text } : { updated }));

    if (!updated) return;
    const task = refreshKeywords(db, [row.id], { runClaude: ctx.runClaude, logFailure: ctx.logFailure });
    if (Array.isArray(ctx.backgroundTasks)) ctx.backgroundTasks.push(task);
  });
}
