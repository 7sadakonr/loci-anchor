import test from 'node:test';
import assert from 'node:assert/strict';
import { handleSessionEnd } from '../../src/hooks/session-end.js';
import { fakeHookInput } from '../helpers/fake-hook-input.js';
import { LOCI_INTERNAL_ENV_VAR } from '../../src/hooks/lib/internal-guard.js';

test('handleSessionEnd posts a close request for the current session', async () => {
  let called = null;
  await handleSessionEnd(fakeHookInput({ session_id: 's1' }), {
    ensureWorkerRunning: async () => true,
    post: async (url, body) => {
      called = { url, body };
      return {};
    },
  });
  assert.ok(called.url.includes('/session/close'));
  assert.strictEqual(called.body.sessionId, 's1');
});

test('handleSessionEnd never throws even when the worker is unreachable', async () => {
  await handleSessionEnd(fakeHookInput({ session_id: 's1' }), {
    ensureWorkerRunning: async () => false,
    post: async () => { throw new Error('should not be called'); },
  });
});

test('handleSessionEnd swallows a post() rejection without throwing', async () => {
  await handleSessionEnd(fakeHookInput({ session_id: 's1' }), {
    ensureWorkerRunning: async () => true,
    post: async () => { throw new Error('network blip'); },
  });
});

test('handleSessionEnd is a no-op for a claude -p session Loci itself spawned', async () => {
  let called = false;
  await handleSessionEnd(fakeHookInput({ session_id: 's1' }), {
    env: { [LOCI_INTERNAL_ENV_VAR]: '1' },
    ensureWorkerRunning: async () => { called = true; return true; },
    post: async () => { called = true; },
  });
  assert.strictEqual(called, false);
});
