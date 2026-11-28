import test from 'node:test';
import assert from 'node:assert/strict';
import { handleSessionStart } from '../../src/hooks/session-start.js';
import { fakeHookInput } from '../helpers/fake-hook-input.js';

const sampleObs = {
  id: 1, file: 'f.ts', ts: '2026-11-28T09:00:00+07:00', kind: 'capture', status: 'open', source: 'direct', text: 'x', plan_ref: null,
};

test('handleSessionStart returns banner + context built from the worker response', async () => {
  const out = await handleSessionStart(fakeHookInput({}), {
    ensureWorkerRunning: async () => true,
    get: async () => ({ observations: [sampleObs] }),
  });
  assert.strictEqual(out.hookSpecificOutput.hookEventName, 'SessionStart');
  assert.ok(out.systemMessage.length > 0);
  assert.ok(out.hookSpecificOutput.additionalContext.length > 0);
});

test('handleSessionStart degrades silently (empty context, no systemMessage) when the worker is unreachable', async () => {
  const out = await handleSessionStart(fakeHookInput({}), {
    ensureWorkerRunning: async () => false,
    get: async () => { throw new Error('down'); },
  });
  assert.strictEqual(out.hookSpecificOutput.additionalContext, '');
  assert.strictEqual(out.systemMessage, undefined);
});
