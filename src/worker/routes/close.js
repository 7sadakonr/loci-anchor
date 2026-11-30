import { isLearningOn, learnFromSignals } from '../learn.js';

export function register(app) {
  app.post('/session/close', (ctx, res) => {
    const { db, body } = ctx;
    const { sessionId } = body;
    const existing = db.prepare('SELECT id FROM sessions WHERE id=?').get(sessionId);
    if (existing) {
      db.prepare('UPDATE sessions SET ended_at=? WHERE id=?').run(new Date().toISOString(), sessionId);
    }
    res.writeHead(204);
    res.end();

    // After responding: SessionEnd has almost no time budget.
    if (!isLearningOn(db)) return;
    const task = learnFromSignals(db, { sessionId, runClaude: ctx.runClaude, logFailure: ctx.logFailure });
    if (Array.isArray(ctx.backgroundTasks)) ctx.backgroundTasks.push(task);
  });
}
