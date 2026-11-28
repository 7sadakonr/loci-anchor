import test from 'node:test';
import assert from 'node:assert/strict';
import { handleUserPromptSubmit } from '../../src/hooks/user-prompt-submit.js';
import { fakeHookInput } from '../helpers/fake-hook-input.js';
import { LOCI_INTERNAL_ENV_VAR } from '../../src/hooks/lib/internal-guard.js';

test('handleUserPromptSubmit never throws when the worker is unreachable', async () => {
  await assert.doesNotReject(
    handleUserPromptSubmit(fakeHookInput({}), {
      ensureWorkerRunning: async () => true,
      post: () => { throw new Error('down'); },
    })
  );
});

test('handleUserPromptSubmit is a no-op for a claude -p session Loci itself spawned', async () => {
  let called = false;
  await handleUserPromptSubmit(fakeHookInput({}), {
    env: { [LOCI_INTERNAL_ENV_VAR]: '1' },
    ensureWorkerRunning: async () => { called = true; return true; },
    post: async () => { called = true; },
  });
  assert.strictEqual(called, false);
});
