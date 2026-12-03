import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ensureWorkerRunning as defaultEnsureWorkerRunning } from './lib/worker-client.js';
import { postWithTimeout as defaultPost } from './lib/post-with-timeout.js';
import { isInternalInvocation } from './lib/internal-guard.js';
import { isMainModule } from './lib/is-main-module.js';
import { runHookCli } from './lib/run-as-cli.js';
import { WORKER_PORT } from '../port.js';

const LOG_PATH = path.join(os.homedir(), '.loci', 'logs', 'hooks.log');

function logFailure(err) {
  try {
    fs.mkdirSync(path.dirname(LOG_PATH), { recursive: true });
    fs.appendFileSync(LOG_PATH, `${new Date().toISOString()} Stop: ${err && err.message ? err.message : err}\n`);
  } catch {
    // logging is best-effort
  }
}

/**
 * Fires every turn (Stop is not only session-end). Tells the worker the
 * session has new work to summarize once it goes quiet. Never throws and
 * never blocks the turn — any failure is logged and swallowed.
 */
export async function handleStop(input, deps = {}) {
  if (isInternalInvocation(deps.env)) return;

  const ensureWorkerRunning = deps.ensureWorkerRunning || defaultEnsureWorkerRunning;
  const post = deps.post || defaultPost;

  try {
    const up = await ensureWorkerRunning(WORKER_PORT);
    if (!up) return;

    await post(`http://127.0.0.1:${WORKER_PORT}/session/summarize`, {
      sessionId: input.session_id,
    });
  } catch (err) {
    logFailure(err);
  }
}

const isMain = isMainModule(import.meta.url);
if (isMain) runHookCli(handleStop);
