import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ensureWorkerRunning as defaultEnsureWorkerRunning } from './lib/worker-client.js';
import { postWithTimeout } from './lib/post-with-timeout.js';
import { isInternalInvocation } from './lib/internal-guard.js';
import { isMainModule } from './lib/is-main-module.js';
import { runHookCli } from './lib/run-as-cli.js';

export const WORKER_PORT = 47475;
// SessionEnd shares a short (~1.5s default) time budget across the whole
// hook, so its own network call gets a tighter cap than Stop's.
const POST_TIMEOUT_MS = 1000;
const LOG_PATH = path.join(os.homedir(), '.loci', 'logs', 'hooks.log');

function logFailure(err) {
  try {
    fs.mkdirSync(path.dirname(LOG_PATH), { recursive: true });
    fs.appendFileSync(LOG_PATH, `${new Date().toISOString()} SessionEnd: ${err && err.message ? err.message : err}\n`);
  } catch {
    // logging is best-effort
  }
}

function defaultPost(url, body) {
  return postWithTimeout(url, body, POST_TIMEOUT_MS);
}

/**
 * SessionEnd has a short (~1.5s) default time budget and no decision
 * control, so this does the minimum: mark the session closed. The real
 * summarization work already happened on Stop. Never throws.
 */
export async function handleSessionEnd(input, deps = {}) {
  if (isInternalInvocation(deps.env)) return;

  const ensureWorkerRunning = deps.ensureWorkerRunning || defaultEnsureWorkerRunning;
  const post = deps.post || defaultPost;

  try {
    const up = await ensureWorkerRunning(WORKER_PORT);
    if (!up) return;

    await post(`http://127.0.0.1:${WORKER_PORT}/session/close`, {
      sessionId: input.session_id,
    });
  } catch (err) {
    logFailure(err);
  }
}

const isMain = isMainModule(import.meta.url);
if (isMain) runHookCli(handleSessionEnd);
