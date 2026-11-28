import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn as spawnChild } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const HEALTH_TIMEOUT_MS = 300;
const DEFAULT_PID_FILE = path.join(os.homedir(), '.loci', 'worker.pid');
const DEFAULT_WORKER_ENTRY = fileURLToPath(new URL('../../worker/main.js', import.meta.url));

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

function defaultSpawn(entryPath) {
  const child = spawnChild(process.execPath, [entryPath], { detached: true, stdio: 'ignore' });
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

  if (await checkHealth(port)) return true;

  try {
    let shouldSpawn = true;
    if (fs.existsSync(pidFile)) {
      const existingPid = Number(fs.readFileSync(pidFile, 'utf8').trim());
      if (isPidAlive(existingPid)) shouldSpawn = false;
    }
    if (shouldSpawn) {
      fs.mkdirSync(path.dirname(pidFile), { recursive: true });
      const pid = spawnFn(workerEntry);
      if (pid) fs.writeFileSync(pidFile, String(pid));
    }
  } catch {
    return false;
  }

  return checkHealth(port);
}
