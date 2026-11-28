import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

const SYSTEM_PROMPT = `You are compressing raw Claude Code tool-use events into structured memory observations.
Given a list of raw events (tool name + payload), produce JSON of the shape:
{"observations":[{"file":string|null,"kind":"capture"|"decision","status":"open"|"resolved","source":"direct"|"teammate","text":string,"planRef":string|null}]}
Only include observations worth remembering across sessions. Respond with JSON only, no prose.`;

async function defaultRunClaude(prompt) {
  const { stdout } = await execFileAsync('claude', ['-p', prompt]);
  return stdout;
}

function buildPrompt(rawEvents) {
  const lines = rawEvents.map((e) => `[${e.tool_name}] ${e.payload}`).join('\n');
  return `${SYSTEM_PROMPT}\n\nRaw events:\n${lines}`;
}

/**
 * Reads un-compressed raw_events for `projectId`, asks the model (via
 * `deps.runClaude`, defaulting to `claude -p`) to turn them into tagged
 * observations, inserts those, and marks the consumed raw_events rows
 * compressed. On any failure (model call rejects, or its output isn't the
 * expected JSON), nothing is inserted and the raw_events rows are left
 * un-compressed (compressed=0) so a later flush can retry them — this
 * never throws.
 */
export async function compressProject(db, projectId, deps = {}) {
  const runClaude = deps.runClaude || defaultRunClaude;

  const rawEvents = db
    .prepare('SELECT * FROM raw_events WHERE project_id=? AND compressed=0 ORDER BY id ASC')
    .all(projectId);

  if (rawEvents.length === 0) return 0;

  let parsed;
  try {
    const output = await runClaude(buildPrompt(rawEvents));
    parsed = JSON.parse(output);
  } catch {
    return 0;
  }

  const observations = Array.isArray(parsed && parsed.observations) ? parsed.observations : [];
  if (observations.length === 0) return 0;

  const insert = db.prepare(
    'INSERT INTO observations (project_id, session_id, ts, file, kind, status, source, text, plan_ref) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
  );
  const sessionId = rawEvents[rawEvents.length - 1].session_id;
  const now = new Date().toISOString();

  for (const obs of observations) {
    insert.run(
      projectId,
      sessionId,
      now,
      obs.file ?? null,
      obs.kind ?? 'capture',
      obs.status ?? 'open',
      obs.source ?? 'direct',
      obs.text ?? '',
      obs.planRef ?? null
    );
  }

  const markCompressed = db.prepare('UPDATE raw_events SET compressed=1 WHERE id=?');
  for (const e of rawEvents) markCompressed.run(e.id);

  return observations.length;
}
