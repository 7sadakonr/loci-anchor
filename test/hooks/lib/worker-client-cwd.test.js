import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ensureWorkerRunning } from '../../../src/hooks/lib/worker-client.js';

test('ensureWorkerRunning spawns the worker with cwd ~/.loci, not whatever project dir the hook runs from', async () => {
  const pidFile = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'loci-pid-')), 'worker.pid');
  let capturedOpts;
  await ensureWorkerRunning(47398, {
    pidFile,
    checkHealth: async () => false,
    sleep: async () => {},
    spawn: (entryPath, opts) => { capturedOpts = opts; return 999; },
  });
  assert.strictEqual(capturedOpts.cwd, path.join(os.homedir(), '.loci'));
});

test('the spawned worker is told which port to listen on', async () => {
  const pidFile = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'loci-pid-')), 'worker.pid');
  let capturedOpts;
  await ensureWorkerRunning(47397, {
    pidFile,
    checkHealth: async () => false,
    sleep: async () => {},
    spawn: (entryPath, opts) => { capturedOpts = opts; return 999; },
  });
  assert.strictEqual(capturedOpts.env.LOCI_PORT, '47397');
  assert.strictEqual(capturedOpts.env.PATH, process.env.PATH);
});
