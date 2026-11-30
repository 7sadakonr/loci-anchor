import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { compressProject } from '../compress.js';
import { runClaude as defaultRunClaude } from '../claude-cli.js';

const SUMMARY_PROMPT_PREFIX = `Summarize this coding session in three short labeled parts: Requested, Completed, Next. Keep it to a few sentences total.\n\nObservations:\n`;
const LOG_PATH = path.join(os.homedir(), '.loci', 'logs', 'worker.log');

function defaultLogFailure(err) {
  try {
    fs.mkdirSync(path.dirname(LOG_PATH), { recursive: true });
    fs.appendFileSync(LOG_PATH, `${new Date().toISOString()} session/summarize: ${err && err.message ? err.message : err}\n`);
  } catch {
    // logging is best-effort
  }
}

function buildSummaryPrompt(observations) {
  const lines = observations.map((o) => `- [${o.kind}/${o.status}] ${o.text}`).join('\n');
  return `${SUMMARY_PROMPT_PREFIX}${lines}`;
}

async function summarizeInBackground(db, sessionId, projectId, runClaude, logFailure) {
  // Flush any pending raw_events first, so the summary sees the most
  // complete set of observations available.
  await compressProject(db, projectId, { runClaude, logFailure });

  const observations = db
    .prepare('SELECT * FROM observations WHERE session_id=? ORDER BY ts ASC, id ASC')
    .all(sessionId);
  if (observations.length === 0) return;

  let summary;
  try {
    summary = await runClaude(buildSummaryPrompt(observations));
  } catch (err) {
    logFailure(err);
    return;
  }
  // Never replace a good summary with nothing.
  if (!summary.trim()) return;

  db.prepare('UPDATE sessions SET summary=? WHERE id=?').run(summary, sessionId);
}

export function register(app) {
  app.post('/session/summarize', (ctx, res) => {
    const { db, body } = ctx;
    const runClaude = ctx.runClaude || defaultRunClaude;
    const logFailure = ctx.logFailure || defaultLogFailure;
    const { sessionId } = body;

    const session = db.prepare('SELECT * FROM sessions WHERE id=?').get(sessionId);
    if (!session) {
      res.writeHead(404, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'session not found' }));
      return;
    }

    // Final review finding: this used to `await` compression AND a second
    // `claude -p` call before responding, which meant the Stop hook (which
    // awaits this request) blocked every turn on one or two full headless
    // Claude runs — up to the hook's full timeout if one hung. Respond
    // immediately once the session is validated; do the actual
    // compress+summarize work after, without blocking the response.
    res.writeHead(202, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ accepted: true }));

    const task = summarizeInBackground(db, sessionId, session.project_id, runClaude, logFailure).catch(
      logFailure
    );
    // Test-only seam: lets tests await the background work deterministically
    // instead of racing a real timer.
    if (Array.isArray(ctx.backgroundTasks)) ctx.backgroundTasks.push(task);
  });
}
