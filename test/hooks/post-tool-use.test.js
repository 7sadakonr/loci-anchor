import test from 'node:test';
import assert from 'node:assert/strict';
import { handlePostToolUse } from '../../src/hooks/post-tool-use.js';
import { fakeHookInput } from '../helpers/fake-hook-input.js';
import { LOCI_INTERNAL_ENV_VAR } from '../../src/hooks/lib/internal-guard.js';

test('handlePostToolUse is a no-op for a claude -p session Loci itself spawned (prevents a recursive compress/summarize loop)', async () => {
  let called = false;
  await handlePostToolUse(fakeHookInput({}), {
    env: { [LOCI_INTERNAL_ENV_VAR]: '1' },
    ensureWorkerRunning: async () => { called = true; return true; },
    post: async () => { called = true; },
  });
  assert.strictEqual(called, false);
});

test('handlePostToolUse captures the real tool_input/tool_response fields Claude Code sends (not tool_output, which does not exist)', async () => {
  const sent = [];
  await handlePostToolUse(
    fakeHookInput({
      tool_input: { file_path: 'src/auth.ts', content: 'switched to cookie sessions' },
      tool_response: { success: true },
    }),
    {
      ensureWorkerRunning: async () => true,
      post: (url, body) => sent.push(body),
    }
  );
  assert.ok(sent[0].payload.includes('auth.ts'));
  assert.ok(sent[0].payload.includes('cookie sessions'));
});

test('handlePostToolUse truncates long payloads to ~4000 chars before sending', async () => {
  const sent = [];
  await handlePostToolUse(
    fakeHookInput({ tool_input: { content: 'x'.repeat(10000) }, tool_response: {} }),
    {
      ensureWorkerRunning: async () => true,
      post: (url, body) => sent.push(body),
    }
  );
  assert.ok(sent[0].payload.length <= 4010);
});

test('handlePostToolUse strips <private> content before sending', async () => {
  const sent = [];
  await handlePostToolUse(
    fakeHookInput({ tool_input: { content: 'a <private>secret</private> b' }, tool_response: {} }),
    {
      ensureWorkerRunning: async () => true,
      post: (url, body) => sent.push(body),
    }
  );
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

test('handlePostToolUse skips tools that carry nothing worth remembering, without starting the worker', async () => {
  let called = false;
  await handlePostToolUse(fakeHookInput({ tool_name: 'Skill' }), {
    env: {},
    ensureWorkerRunning: async () => { called = true; return true; },
    post: async () => { called = true; },
  });
  assert.strictEqual(called, false);
});

test('LOCI_SKIP_TOOLS replaces the default skip list', async () => {
  const sent = [];
  const deps = { ensureWorkerRunning: async () => true, post: (u, body) => sent.push(body) };
  await handlePostToolUse(fakeHookInput({ tool_name: 'Skill' }), { ...deps, env: { LOCI_SKIP_TOOLS: 'Bash' } });
  await handlePostToolUse(fakeHookInput({ tool_name: 'Bash' }), { ...deps, env: { LOCI_SKIP_TOOLS: 'Bash' } });
  assert.deepStrictEqual(sent.map((b) => b.tool), ['Skill']);
});
