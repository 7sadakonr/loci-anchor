import { isLearningOn, learnFromSignals } from '../learn.js';
import { summarizeSession } from './summarize.js';

/** The model work a closed session leaves behind: its summary, then habits. */
async function finishSession(ctx, sessionId, known) {
  const { db, runClaude, logFailure } = ctx;
  if (known) await summarizeSession(db, sessionId, { runClaude, logFailure });
  if (isLearningOn(db)) await learnFromSignals(db, { sessionId, runClaude, logFailure });
}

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
    ctx.summaryScheduler?.cancel(sessionId);
    const task = finishSession(ctx, sessionId, Boolean(existing)).catch(ctx.logFailure || console.error);
    if (Array.isArray(ctx.backgroundTasks)) ctx.backgroundTasks.push(task);
  });
}
