import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { resolveProjectSlug } from './lib/project.js';
import { ensureWorkerRunning as defaultEnsureWorkerRunning } from './lib/worker-client.js';
import { isInternalInvocation } from './lib/internal-guard.js';
import { isMainModule } from './lib/is-main-module.js';
import { runHookCli } from './lib/run-as-cli.js';

export const WORKER_PORT = 47475;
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
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

/** Opens/continues the session record. Never throws. */
export async function handleUserPromptSubmit(input, deps = {}) {
  if (isInternalInvocation(deps.env)) return;

  const ensureWorkerRunning = deps.ensureWorkerRunning || defaultEnsureWorkerRunning;
  const post = deps.post || defaultPost;

  try {
    const { slug } = resolveProjectSlug(input.cwd);
    const up = await ensureWorkerRunning(WORKER_PORT);
    if (!up) return;

    await post(`http://127.0.0.1:${WORKER_PORT}/session/open`, {
      projectSlug: slug,
      sessionId: input.session_id,
    });
  } catch (err) {
    logFailure(err);
  }
}

const isMain = isMainModule(import.meta.url);
if (isMain) runHookCli(handleUserPromptSubmit);
