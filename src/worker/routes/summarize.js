import { compressProject } from '../compress.js';
import { runClaude as defaultRunClaude } from '../claude-cli.js';

const SUMMARY_PROMPT_PREFIX = `Summarize this coding session in three short labeled parts: Requested, Completed, Next. Keep it to a few sentences total.\n\nObservations:\n`;

function buildSummaryPrompt(observations) {
  const lines = observations.map((o) => `- [${o.kind}/${o.status}] ${o.text}`).join('\n');
  return `${SUMMARY_PROMPT_PREFIX}${lines || '(no observations recorded)'}`;
}

export function register(app) {
  app.post('/session/summarize', async (ctx, res) => {
    const { db, body } = ctx;
    const runClaude = ctx.runClaude || defaultRunClaude;
    const { sessionId } = body;

    const session = db.prepare('SELECT * FROM sessions WHERE id=?').get(sessionId);
    if (!session) {
      res.writeHead(404, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'session not found' }));
      return;
    }

    // Flush any pending raw_events for this session's project first, so the
    // summary sees the most complete set of observations available.
    await compressProject(db, session.project_id, { runClaude });

    const observations = db
      .prepare('SELECT * FROM observations WHERE project_id=? ORDER BY ts ASC')
      .all(session.project_id);

    let summary = '';
    try {
      summary = await runClaude(buildSummaryPrompt(observations));
    } catch {
      summary = '';
    }

    db.prepare('UPDATE sessions SET summary=? WHERE id=?').run(summary, sessionId);

    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ summary }));
  });
}
