import test from 'node:test';
import assert from 'node:assert/strict';
import { handleUserPromptSubmit } from '../../src/hooks/user-prompt-submit.js';
import { fakeHookInput } from '../helpers/fake-hook-input.js';

test('handleUserPromptSubmit never throws when the worker is unreachable', async () => {
  await assert.doesNotReject(
    handleUserPromptSubmit(fakeHookInput({}), {
      ensureWorkerRunning: async () => true,
      post: () => { throw new Error('down'); },
    })
  );
});
