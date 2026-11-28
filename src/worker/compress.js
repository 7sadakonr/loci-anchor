import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { runClaude as defaultRunClaude } from './claude-cli.js';

const SYSTEM_PROMPT = `You are compressing raw Claude Code tool-use events into structured memory observations.
Given a list of raw events (tool name + payload), produce JSON of the shape:
{"observations":[{"file":string|null,"kind":"capture"|"decision","status":"open"|"resolved","source":"direct"|"teammate","text":string,"planRef":string|null}]}
Only include observations worth remembering across sessions. Respond with JSON only, no prose.`;

const LOG_PATH = path.join(os.homedir(), '.loci', 'logs', 'worker.log');

function defaultLogFailure(err) {
  try {
    fs.mkdirSync(path.dirname(LOG_PATH), { recursive: true });
    fs.appendFileSync(LOG_PATH, `${new Date().toISOString()} compressProject: ${err && err.message ? err.message : err}\n`);
  } catch {
    // logging is best-effort
  }
}

function buildPrompt(rawEvents) {
  const lines = rawEvents.map((e) => `[${e.tool_name}] ${e.payload}`).join('\n');
  return `${SYSTEM_PROMPT}\n\nRaw events:\n${lines}`;
}

/**
 * Models often wrap JSON in a ```json ... ``` fence, or add a stray word
 * before/after it, even when told to respond with JSON only. Pull out the
 * first balanced {...} block rather than assuming the whole string parses.
 */
function extractJson(output) {
  const start = output.indexOf('{');
  if (start === -1) throw new Error('no JSON object found in model output');
  let depth = 0;
  for (let i = start; i < output.length; i++) {
    if (output[i] === '{') depth++;
    else if (output[i] === '}') {
      depth--;
      if (depth === 0) return JSON.parse(output.slice(start, i + 1));
    }
  }
  throw new Error('unterminated JSON object in model output');
}

// Serializes compressProject calls per project so two overlapping callers
// (the debounce scheduler, Stop, and a manual `/compress`) never both
// select the same un-compressed raw_events rows and double-insert
// observations from them (found in final review).
const projectLocks = new Map();

async function doCompress(db, projectId, deps) {
  const runClaude = deps.runClaude || defaultRunClaude;
  const logFailure = deps.logFailure || defaultLogFailure;

  const rawEvents = db
    .prepare('SELECT * FROM raw_events WHERE project_id=? AND compressed=0 ORDER BY id ASC')
    .all(projectId);

  if (rawEvents.length === 0) return 0;

  let parsed;
  try {
    const output = await runClaude(buildPrompt(rawEvents));
    parsed = extractJson(output);
  } catch (err) {
    logFailure(err);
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

/**
 * Reads un-compressed raw_events for `projectId`, asks the model (via
 * `deps.runClaude`, defaulting to `claude -p`) to turn them into tagged
 * observations, inserts those, and marks the consumed raw_events rows
 * compressed. On any failure (model call rejects, or its output isn't the
 * expected JSON), nothing is inserted and the raw_events rows are left
 * un-compressed (compressed=0) so a later flush can retry them — this
 * never throws, and every failure is logged (to deps.logFailure, or
 * ~/.loci/logs/worker.log by default).
 *
 * Calls for the same projectId are serialized: a call that starts while
 * another for the same project is still running waits for it to finish
 * first, so the two never select and compress the same rows twice.
 */
export function compressProject(db, projectId, deps = {}) {
  const prior = projectLocks.get(projectId) || Promise.resolve();
  const run = prior.then(() => doCompress(db, projectId, deps));
  projectLocks.set(
    projectId,
    run.catch(() => {})
  );
  return run;
}
