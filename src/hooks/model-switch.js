import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ensureWorkerRunning as defaultEnsureWorkerRunning } from './lib/worker-client.js';
import { postSignal, SIGNAL_URL } from './lib/send-signal.js';
import { isInternalInvocation } from './lib/internal-guard.js';
import { isMainModule } from './lib/is-main-module.js';
import { runHookCli } from './lib/run-as-cli.js';
import { WORKER_PORT } from '../port.js';

const LOG_PATH = path.join(os.homedir(), '.loci', 'logs', 'hooks.log');

function logFailure(err) {
  try {
    fs.mkdirSync(path.dirname(LOG_PATH), { recursive: true });
    fs.appendFileSync(LOG_PATH, `${new Date().toISOString()} PostModelSwitch: ${err && err.message ? err.message : err}\n`);
  } catch {
    // logging is best-effort
  }
}

/** Records a model change as a working-style signal. Never throws. */
export async function handleModelSwitch(input, deps = {}) {
  if (isInternalInvocation(deps.env)) return;

  const ensureWorkerRunning = deps.ensureWorkerRunning || defaultEnsureWorkerRunning;
  const post = deps.post || postSignal;

  try {
    if (!(await ensureWorkerRunning(WORKER_PORT))) return;
    await post(SIGNAL_URL, {
      sessionId: input.session_id,
      kind: 'model_switch',
      model: input.to_model,
      text: `${input.from_model} → ${input.to_model} (${input.source})`,
    });
  } catch (err) {
    logFailure(err);
  }
}

const isMain = isMainModule(import.meta.url);
if (isMain) runHookCli(handleModelSwitch);
