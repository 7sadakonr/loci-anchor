import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ensureWorkerRunning } from '../../../src/hooks/lib/worker-client.js';
import { DEFAULT_PORT } from '../../../src/port.js';

// Reproduces a real race found during Task 14's manual end-to-end check:
// right after spawning the worker, the very next /health check still sees
// ECONNREFUSED (the process hasn't bound its port yet), even though the
// worker comes up a short moment later (~100-200ms observed in practice).
// ensureWorkerRunning must give the spawned process a brief grace period
// before its post-spawn health recheck, not just retry instantly.
test('ensureWorkerRunning waits briefly after spawning before its retry health check', async () => {
  const pidFile = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'loci-pid-')), 'worker.pid');
  let healthCallCount = 0;
  const checkHealth = async () => {
    healthCallCount++;
    // Pretend the worker only becomes healthy starting from the 2nd check.
    return healthCallCount >= 2;
  };
  const sleepCalls = [];
  const sleep = async (ms) => { sleepCalls.push(ms); };

  const result = await ensureWorkerRunning(DEFAULT_PORT, {
    spawn: () => 12345,
    pidFile,
    checkHealth,
    sleep,
  });

  assert.strictEqual(result, true);
  assert.strictEqual(healthCallCount, 2);
  assert.ok(sleepCalls.length >= 1 && sleepCalls[0] > 0);
});
