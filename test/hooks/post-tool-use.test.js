import test from 'node:test';
import assert from 'node:assert/strict';
import { handlePostToolUse } from '../../src/hooks/post-tool-use.js';
import { resolveProjectSlug } from '../../src/hooks/lib/project.js';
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

test('handlePostToolUse truncates long payloads to ~1800 chars before sending', async () => {
  const sent = [];
  await handlePostToolUse(
    fakeHookInput({ tool_input: { content: 'word '.repeat(2000) }, tool_response: {} }),
    {
      ensureWorkerRunning: async () => true,
      post: (url, body) => sent.push(body),
    }
  );
  assert.ok(sent[0].payload.length <= 1810);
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

async function capture(input) {
  const sent = [];
  await handlePostToolUse(fakeHookInput(input), {
    env: {},
    ensureWorkerRunning: async () => true,
    post: (url, body) => sent.push(body),
  });
  return sent[0].payload;
}

test('handlePostToolUse replaces base64 data such as screenshots before sending', async () => {
  const payload = await capture({
    tool_name: 'mcp__claude-in-chrome__browser_batch',
    tool_input: { action: 'screenshot' },
    tool_response: [{ type: 'image', source: { data: `/9j/${'AbC1+/'.repeat(2000)}==` } }, { type: 'text', text: 'Tab: Backup Tracker' }],
  });
  assert.ok(payload.includes('[binary]'));
  assert.ok(payload.includes('Backup Tracker'));
  assert.ok(payload.length < 300, payload);
});

test('handlePostToolUse drops the whole-file copies Edit and Write return', async () => {
  const edit = await capture({
    tool_name: 'Edit',
    tool_input: { file_path: 'a.js', old_string: 'before', new_string: 'after' },
    tool_response: { filePath: 'a.js', originalFile: 'ORIGINAL', structuredPatch: [{ lines: ['PATCH'] }] },
  });
  assert.ok(edit.includes('before') && edit.includes('after'));
  assert.ok(!edit.includes('ORIGINAL') && !edit.includes('PATCH'));

  const write = await capture({
    tool_name: 'Write',
    tool_input: { file_path: 'b.js', content: 'BODY' },
    tool_response: { filePath: 'b.js', content: 'BODY' },
  });
  assert.strictEqual(write.split('BODY').length - 1, 1);
});

test('handlePostToolUse keeps only an excerpt of what a read-only tool returned', async () => {
  const payload = await capture({ tool_name: 'Read', tool_input: { file_path: 'a.js' }, tool_response: { content: 'line '.repeat(500) } });
  assert.ok(payload.includes('a.js'));
  assert.ok(payload.length < 420, String(payload.length));
});

test('handlePostToolUse does not capture what Loci itself returned', async () => {
  const sent = [];
  await handlePostToolUse(fakeHookInput({ tool_name: 'mcp__plugin_loci-anchor_loci__loci_search' }), {
    env: {},
    ensureWorkerRunning: async () => true,
    post: (url, body) => sent.push(body),
  });
  assert.strictEqual(sent.length, 0);
});

test('handlePostToolUse keeps those fields for other tools', async () => {
  const payload = await capture({ tool_name: 'Read', tool_input: {}, tool_response: { content: 'READ-BODY' } });
  assert.ok(payload.includes('READ-BODY'));
});

test('handlePostToolUse says which folder the project is', async () => {
  const sent = [];
  const input = fakeHookInput({});
  await handlePostToolUse(input, { ensureWorkerRunning: async () => true, post: (url, body) => sent.push(body) });
  const { slug, path, gitRemote, isGit } = resolveProjectSlug(input.cwd);
  assert.deepStrictEqual(
    [sent[0].projectSlug, sent[0].projectPath, sent[0].gitRemote, sent[0].isGit],
    [slug, path, gitRemote, isGit]
  );
});
