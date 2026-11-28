import test from 'node:test';
import assert from 'node:assert/strict';
import { handleStop } from '../../src/hooks/stop.js';
import { fakeHookInput } from '../helpers/fake-hook-input.js';

test('handleStop posts a summarize request for the current session', async () => {
  let called = null;
  await handleStop(fakeHookInput({ session_id: 's1' }), {
    ensureWorkerRunning: async () => true,
    post: async (url, body) => {
      called = { url, body };
      return {};
    },
  });
  assert.ok(called.url.includes('/session/summarize'));
  assert.strictEqual(called.body.sessionId, 's1');
});

test('handleStop never throws even when the worker is unreachable', async () => {
  await handleStop(fakeHookInput({ session_id: 's1' }), {
    ensureWorkerRunning: async () => false,
    post: async () => { throw new Error('should not be called'); },
  });
});

test('handleStop swallows a post() rejection without throwing', async () => {
  await handleStop(fakeHookInput({ session_id: 's1' }), {
    ensureWorkerRunning: async () => true,
    post: async () => { throw new Error('network blip'); },
  });
});
