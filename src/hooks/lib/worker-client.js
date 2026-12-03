import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawn as spawnChild } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { VERSION } from '../../version.js';

const HEALTH_TIMEOUT_MS = 300;
// A freshly spawned worker needs a moment to load modules, open the
// database, and bind its port before it can answer /health — observed at
// ~100-200ms in practice. Retrying instantly after spawn hits this race
// (ECONNREFUSED returns near-instantly, well under HEALTH_TIMEOUT_MS), so
// the post-spawn retry waits this long first.
const POST_SPAWN_DELAY_MS = 400;
// How long to wait for a replaced worker to release the port.
const STOP_POLL_MS = 50;
const STOP_POLLS = 10;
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
    if (!res.ok) return false;
    const { version, pid } = await res.json();
    return { version, pid };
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

function readPid(pidFile) {
  try {
    return Number(fs.readFileSync(pidFile, 'utf8').trim()) || undefined;
  } catch {
    return undefined;
  }
}

function runQuietly(command, args) {
  try {
    return execFileSync(command, args, { stdio: ['ignore', 'pipe', 'ignore'], timeout: 500 }).toString().trim();
  } catch {
    return '';
  }
}

const commandOfPid = (pid) => runQuietly('ps', ['-p', String(pid), '-o', 'command=']);
const pidListeningOn = (port) =>
  Number(runQuietly('lsof', ['-nP', `-iTCP:${port}`, '-sTCP:LISTEN', '-t']).split('\n')[0]) || undefined;

/** Version 0.2.0 reports no version at all, which counts as older. */
function isOlderThanThis(version) {
  if (!version) return true;
  return version.localeCompare(VERSION, 'en', { numeric: true }) < 0;
}

/**
 * Asks the running worker's process to exit. 0.2.0 reports no PID and could
 * leave a dead one in the pid file, so the port's listener is checked too.
 * A candidate is only killed if its command line is a Loci worker. Returns
 * false (kills nothing) when no candidate qualifies.
 */
export function stopWorker(info, port, deps = {}) {
  const pidFile = deps.pidFile || DEFAULT_PID_FILE;
  const commandOf = deps.commandOf || commandOfPid;
  const listenerPid = deps.listenerPid || pidListeningOn;
  const kill = deps.kill || ((pid) => process.kill(pid, 'SIGTERM'));
  const isWorker = (pid) => Boolean(pid) && /worker[/\\]main\.js/.test(commandOf(pid));

  const candidates = [() => info?.pid, () => listenerPid(port), () => readPid(pidFile)];
  for (const candidate of candidates) {
    const pid = candidate();
    if (!isWorker(pid)) continue;
    try {
      kill(pid);
      return true;
    } catch {
      return false;
    }
  }
  return false;
}

function defaultSpawn(entryPath, opts) {
  const child = spawnChild(process.execPath, [entryPath], { detached: true, stdio: 'ignore', ...opts });
  child.unref();
  return child.pid;
}

/**
 * Tries /health. A worker older than this plugin is stopped and replaced (and
 * kept in use if it can't be stopped safely). With no answer, spawns the
 * worker and retries once; the worker writes its own PID file once it owns
 * the port. Never throws — any failure along the way just means false.
 */
export async function ensureWorkerRunning(port, opts = {}) {
  const spawnFn = opts.spawn || defaultSpawn;
  const workerEntry = opts.workerEntry || DEFAULT_WORKER_ENTRY;
  const pidFile = opts.pidFile || DEFAULT_PID_FILE;
  const doCheckHealth = opts.checkHealth || checkHealth;
  const doStop = opts.stopWorker || ((info) => stopWorker(info, port, { pidFile }));
  const sleep = opts.sleep || defaultSleep;

  let spawned = false;
  try {
    const health = await doCheckHealth(port);
    if (health) {
      if (health === true || !isOlderThanThis(health.version)) return true;
      if (!doStop(health)) return true;
      for (let i = 0; i < STOP_POLLS && (await doCheckHealth(port)); i++) await sleep(STOP_POLL_MS);
    } else if (isPidAlive(readPid(pidFile))) {
      // Alive but not answering: probably just briefly slow, so allow one
      // grace-period recheck before spawning (a duplicate that can't bind the
      // port exits on its own).
      await sleep(POST_SPAWN_DELAY_MS);
      if (await doCheckHealth(port)) return true;
    }

    fs.mkdirSync(path.dirname(pidFile), { recursive: true });
    fs.mkdirSync(WORKER_CWD, { recursive: true });
    spawned = Boolean(spawnFn(workerEntry, { cwd: WORKER_CWD, env: { ...process.env, LOCI_PORT: String(port) } }));
  } catch {
    return false;
  }

  // Give a freshly spawned process a moment to actually bind its port
  // before checking again — an instant recheck reliably loses this race.
  if (spawned) await sleep(POST_SPAWN_DELAY_MS);

  return Boolean(await doCheckHealth(port));
}
