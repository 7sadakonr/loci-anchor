import test from 'node:test';
import assert from 'node:assert/strict';
import { handlePostToolUse } from '../../src/hooks/post-tool-use.js';
import { fakeHookInput } from '../helpers/fake-hook-input.js';

test('handlePostToolUse truncates long payloads to ~4000 chars before sending', async () => {
  const sent = [];
  await handlePostToolUse(fakeHookInput({ tool_output: 'x'.repeat(10000) }), {
    ensureWorkerRunning: async () => true,
    post: (url, body) => sent.push(body),
  });
  assert.ok(sent[0].payload.length <= 4010);
});

test('handlePostToolUse strips <private> content before sending', async () => {
  const sent = [];
  await handlePostToolUse(fakeHookInput({ tool_output: 'a <private>secret</private> b' }), {
    ensureWorkerRunning: async () => true,
    post: (url, body) => sent.push(body),
  });
  assert.ok(!sent[0].payload.includes('secret'));
});

test('handlePostToolUse never throws when the worker is unreachable', async () => {
  await assert.doesNotReject(
    handlePostToolUse(fakeHookInput({}), {
      ensureWorkerRunning: async () => true,
      post: () => { throw new Error('down'); },
    })
  );
});
