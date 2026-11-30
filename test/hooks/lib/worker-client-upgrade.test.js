import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { once } from 'node:events';
import { spawn } from 'node:child_process';
import { ensureWorkerRunning, stopWorker } from '../../../src/hooks/lib/worker-client.js';
import { VERSION } from '../../../src/version.js';

// A fake worker: `running` is what /health reports, stop() kills it.
function harness(running, { stoppable = true } = {}) {
  const state = { running, stopped: [], spawned: 0 };
  const opts = {
    pidFile: path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'loci-pid-')), 'worker.pid'),
    sleep: async () => {},
    checkHealth: async () => state.running,
    stopWorker: (info) => {
      state.stopped.push(info);
      if (stoppable) state.running = false;
      return stoppable;
    },
    spawn: () => {
      state.spawned++;
      state.running = { version: VERSION, pid: 2 };
      return 2;
    },
  };
  return { state, opts };
}

for (const [label, running] of [
  ['reports no version (0.2.0)', { version: undefined, pid: undefined }],
  ['is older', { version: '0.1.9', pid: 1 }],
]) {
  test(`ensureWorkerRunning replaces a worker that ${label}`, async () => {
    const { state, opts } = harness(running);
    assert.strictEqual(await ensureWorkerRunning(47398, opts), true);
    assert.strictEqual(state.stopped.length, 1);
    assert.strictEqual(state.spawned, 1);
  });
}

for (const [label, version] of [['the same version', VERSION], ['newer', '99.0.0']]) {
  test(`ensureWorkerRunning keeps a worker that is ${label}`, async () => {
    const { state, opts } = harness({ version, pid: 1 });
    assert.strictEqual(await ensureWorkerRunning(47398, opts), true);
    assert.strictEqual(state.stopped.length, 0);
    assert.strictEqual(state.spawned, 0);
  });
}

test('ensureWorkerRunning keeps using an old worker it cannot safely stop', async () => {
  const { state, opts } = harness({ version: '0.1.9', pid: 1 }, { stoppable: false });
  assert.strictEqual(await ensureWorkerRunning(47398, opts), true);
  assert.strictEqual(state.spawned, 0);
});

test('stopWorker only kills a process whose command line is a Loci worker', () => {
  const killed = [];
  const commands = { 10: '/usr/bin/vim notes.txt', 11: 'node /x/loci-anchor/0.2.0/src/worker/main.js' };
  const deps = {
    pidFile: '/nonexistent/worker.pid',
    commandOf: (pid) => commands[pid] || '',
    listenerPid: () => undefined,
    kill: (pid) => killed.push(pid),
  };
  assert.strictEqual(stopWorker({ pid: 10 }, 47398, deps), false);
  assert.strictEqual(stopWorker({ pid: 11 }, 47398, deps), true);
  assert.strictEqual(stopWorker({}, 47398, { ...deps, listenerPid: () => 11 }), true);
  assert.deepStrictEqual(killed, [11, 11]);
});

// End to end with real processes: a 0.2.0-style worker is stopped.
test('stopWorker finds and stops a real worker that reports no pid', async () => {
  const dir = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'loci-old-')), 'worker');
  fs.mkdirSync(dir);
  const entry = path.join(dir, 'main.js');
  fs.writeFileSync(entry, "setInterval(() => {}, 1000); process.stdout.write('up');");
  const child = spawn(process.execPath, [entry], { stdio: ['ignore', 'pipe', 'ignore'] });
  await once(child.stdout, 'data');
  const pidFile = path.join(dir, 'worker.pid');
  fs.writeFileSync(pidFile, String(child.pid));

  const exited = once(child, 'exit');
  assert.strictEqual(stopWorker({}, 1, { pidFile, listenerPid: () => undefined }), true);
  await exited;
});
