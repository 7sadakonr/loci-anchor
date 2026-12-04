import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { resolveProjectSlug, projectFields } from './lib/project.js';
import { ensureWorkerRunning as defaultEnsureWorkerRunning } from './lib/worker-client.js';
import { parseCommand, runCommand, getJson, postJson, openInBrowser } from './lib/commands.js';
import { promptForLearning, isStandingInstruction } from './lib/learning-filter.js';
import { postSignal, SIGNAL_URL } from './lib/send-signal.js';
import { isInternalInvocation } from './lib/internal-guard.js';
import { isMainModule } from './lib/is-main-module.js';
import { runHookCli } from './lib/run-as-cli.js';
import { tokenHeaders } from './lib/token.js';
import { WORKER_PORT } from '../port.js';

const LOG_PATH = path.join(os.homedir(), '.loci', 'logs', 'hooks.log');

function logFailure(err) {
  try {
    fs.mkdirSync(path.dirname(LOG_PATH), { recursive: true });
    fs.appendFileSync(LOG_PATH, `${new Date().toISOString()} UserPromptSubmit: ${err && err.message ? err.message : err}\n`);
  } catch {
    // logging is best-effort
  }
}

async function defaultPost(url, body) {
  return fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...tokenHeaders() },
    body: JSON.stringify(body),
  });
}

/**
 * Answers a `loci …` command itself: `decision: 'block'` shows `reason` to the person and
 * keeps the message away from the model, so it costs no tokens.
 */
export async function answerCommand(command, input, deps) {
  const ensureWorkerRunning = deps.ensureWorkerRunning || defaultEnsureWorkerRunning;
  let reason;
  try {
    reason = (await ensureWorkerRunning(WORKER_PORT))
      ? await runCommand(command, {
          projectSlug: () => resolveProjectSlug(input.cwd).slug,
          project: () => projectFields(input.cwd),
          get: deps.get || getJson,
          post: deps.post || postJson,
          open: deps.open || openInBrowser,
          sessionId: input.session_id,
        })
      : 'Loci worker is not running, so the command was not run. See ~/.loci/logs/.';
  } catch (err) {
    logFailure(err);
    reason = `Loci command failed: ${err && err.message ? err.message : err}`;
  }
  // Not `continue: false`: that keeps the command in the transcript as a turn
  // with no reply, so tools that watch the log show Claude as still working.
  // The price is Claude Code's "operation blocked by hook" label on the reason;
  // `/loci …` normally never gets here, as hooks/register.tsx answers it first.
  return {
    decision: 'block',
    reason,
    hookSpecificOutput: { hookEventName: 'UserPromptSubmit', suppressOriginalPrompt: true },
  };
}

/**
 * Runs a `loci …` command, or for any other message opens/continues the
 * session record and offers the message as a learning signal. Never throws.
 */
export async function handleUserPromptSubmit(input, deps = {}) {
  if (isInternalInvocation(deps.env)) return;

  const command = parseCommand(input.prompt);
  if (command) return answerCommand(command, input, deps);

  const ensureWorkerRunning = deps.ensureWorkerRunning || defaultEnsureWorkerRunning;
  const post = deps.post || defaultPost;

  try {
    const project = projectFields(input.cwd);
    const up = await ensureWorkerRunning(WORKER_PORT);
    if (!up) return;

    await post(`http://127.0.0.1:${WORKER_PORT}/session/open`, {
      ...project,
      sessionId: input.session_id,
    });

    const text = promptForLearning(input.prompt);
    if (text) {
      await (deps.post || postSignal)(SIGNAL_URL, {
        sessionId: input.session_id,
        kind: 'prompt',
        text,
        explicit: isStandingInstruction(text),
        permissionMode: input.permission_mode,
      });

      // What the person said is memory too: it rides in the next compression
      // batch, so instructions survive /clear. Any `loci …` command returned
      // earlier and never gets here.
      await post(`http://127.0.0.1:${WORKER_PORT}/ingest`, {
        ...project,
        sessionId: input.session_id,
        tool: 'UserPrompt',
        payload: isStandingInstruction(text) ? `(standing instruction) ${text}` : text,
      });
    }
  } catch (err) {
    logFailure(err);
  }
}

const isMain = isMainModule(import.meta.url);
if (isMain) runHookCli(handleUserPromptSubmit);
