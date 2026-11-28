import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn as spawnChild } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const HEALTH_TIMEOUT_MS = 300;
// A freshly spawned worker needs a moment to load modules, open the
// database, and bind its port before it can answer /health — observed at
// ~100-200ms in practice. Retrying instantly after spawn hits this race
// (ECONNREFUSED returns near-instantly, well under HEALTH_TIMEOUT_MS), so
// the post-spawn retry waits this long first.
const POST_SPAWN_DELAY_MS = 400;
const DEFAULT_PID_FILE = path.join(os.homedir(), '.loci', 'worker.pid');
const DEFAULT_WORKER_ENTRY = fileURLToPath(new URL('../../worker/main.js', import.meta.url));
// The worker serves every project, so it shouldn't run from whatever one
// project dir happened to spawn it — and a nested `claude -p` it launches
// (see claude-cli.js's LOCI_INTERNAL guard) shouldn't inherit a random
// project cwd either.
const WORKER_CWD = path.join(os.homedir(), '.loci');

function defaultSleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function checkHealth(port) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), HEALTH_TIMEOUT_MS);
  try {
    const res = await fetch(`http://127.0.0.1:${port}/health`, { signal: controller.signal });
    return res.ok;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

function isPidAlive(pid) {
  if (!pid) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

function defaultSpawn(entryPath, opts) {
  const child = spawnChild(process.execPath, [entryPath], { detached: true, stdio: 'ignore', ...opts });
  child.unref();
  return child.pid;
}

/**
 * Tries /health; on failure, spawns the worker (unless its PID file names an
 * already-living process) and retries once. Never throws — any failure
 * along the way (spawn, filesystem) just means this returns false.
 */
export async function ensureWorkerRunning(port, opts = {}) {
  const spawnFn = opts.spawn || defaultSpawn;
  const workerEntry = opts.workerEntry || DEFAULT_WORKER_ENTRY;
  const pidFile = opts.pidFile || DEFAULT_PID_FILE;
  const doCheckHealth = opts.checkHealth || checkHealth;
  const sleep = opts.sleep || defaultSleep;

  if (await doCheckHealth(port)) return true;

  let spawned = false;
  try {
    let shouldSpawn = true;
    if (fs.existsSync(pidFile)) {
      const existingPid = Number(fs.readFileSync(pidFile, 'utf8').trim());
      if (isPidAlive(existingPid)) {
        // The PID is alive, but we already know /health isn't answering
        // (checked above). That's consistent with the real worker just
        // being briefly slow, so give it one grace-period recheck before
        // concluding it's a stale/foreign PID (reused by an unrelated
        // process, or a worker hung without ever binding its port) and
        // spawning a replacement. Without this, a stale PID file would
        // permanently block respawn and silently break memory capture
        // until a human deleted it by hand.
        await sleep(POST_SPAWN_DELAY_MS);
        if (await doCheckHealth(port)) return true;
      }
    }
    if (shouldSpawn) {
      fs.mkdirSync(path.dirname(pidFile), { recursive: true });
      fs.mkdirSync(WORKER_CWD, { recursive: true });
      const pid = spawnFn(workerEntry, { cwd: WORKER_CWD });
      if (pid) {
        fs.writeFileSync(pidFile, String(pid));
        spawned = true;
      }
    }
  } catch {
    return false;
  }

  // Give a freshly spawned process a moment to actually bind its port
  // before checking again — an instant recheck reliably loses this race.
  // (No need to wait when we found an already-living PID — that process
  // either already answers /health or is stuck for some other reason.)
  if (spawned) await sleep(POST_SPAWN_DELAY_MS);

  return doCheckHealth(port);
}
