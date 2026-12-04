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

test('a loci command is answered by the hook and blocked from the model', async () => {
  const posted = [];
  const result = await handleUserPromptSubmit(fakeHookInput({ prompt: 'loci status' }), {
    ensureWorkerRunning: async () => true,
    get: async () => ({ pending: 0 }),
    post: async (url) => { posted.push(url); },
  });
  assert.strictEqual(result.decision, 'block');
  assert.strictEqual(result.continue, undefined);
  assert.strictEqual(result.hookSpecificOutput.suppressOriginalPrompt, true);
  assert.match(result.reason, /worker: up/);
  assert.deepStrictEqual(posted, []); // a command does not open a session
});

test('a loci command is still blocked, with an explanation, when the worker is down', async () => {
  const result = await handleUserPromptSubmit(fakeHookInput({ prompt: 'loci memory' }), {
    ensureWorkerRunning: async () => false,
  });
  assert.strictEqual(result.decision, 'block');
  assert.strictEqual(result.continue, undefined);
  assert.match(result.reason, /worker is not running/i);
});

test('an ordinary message mentioning loci is passed through', async () => {
  const result = await handleUserPromptSubmit(fakeHookInput({ prompt: 'loci ทำงานยังไง' }), {
    ensureWorkerRunning: async () => true,
    post: async () => {},
  });
  assert.strictEqual(result, undefined);
});

test('loci ui points the page at the project of the session folder', async () => {
  const opened = [];
  await handleUserPromptSubmit(fakeHookInput({ prompt: 'loci ui', cwd: '/no/such/folder' }), {
    ensureWorkerRunning: async () => true,
    post: async () => ({ ticket: 'abc' }),
    open: (url) => (opened.push(url), true),
  });
  const params = new URLSearchParams(new URL(opened[0]).hash.slice(1));
  assert.strictEqual(params.get('p'), 'no-such-folder');
});

async function posted(prompt) {
  const bodies = [];
  await handleUserPromptSubmit(fakeHookInput({ prompt, permission_mode: 'plan', session_id: 's9' }), {
    ensureWorkerRunning: async () => true,
    post: async (url, body) => bodies.push([new URL(url).pathname, body]),
  });
  return bodies;
}

test('an ordinary message is offered for learning after its secrets are removed', async () => {
  const [open, signal] = await posted('use token=abc123 here');
  assert.strictEqual(open[0], '/session/open');
  assert.deepStrictEqual(signal, [
    '/signal',
    { sessionId: 's9', kind: 'prompt', text: 'use [redacted] here', explicit: false, permissionMode: 'plan' },
  ]);
});

test('an automatic message is not offered for learning', async () => {
  const bodies = await posted('<task-notification>done</task-notification>');
  assert.deepStrictEqual(bodies.map((b) => b[0]), ['/session/open']);
});

test('a message is also ingested as a UserPrompt event, cleaned, and marked when it is a standing instruction', async () => {
  const [, , ingest] = await posted('ต่อไปนี้เขียน PR เป็นภาษาไทย token=abc123 <private>secret</private>');
  assert.strictEqual(ingest[0], '/ingest');
  assert.strictEqual(ingest[1].tool, 'UserPrompt');
  assert.strictEqual(ingest[1].sessionId, 's9');
  assert.match(ingest[1].payload, /^\(standing instruction\) /);
  assert.ok(!ingest[1].payload.includes('abc123') && !ingest[1].payload.includes('secret'));
});

test('an ordinary one-off message is ingested without the standing-instruction mark', async () => {
  const [, , ingest] = await posted('เปิด PR ให้หน่อย');
  assert.strictEqual(ingest[1].payload, 'เปิด PR ให้หน่อย');
});

test('a loci command is never ingested as a memory', async () => {
  const bodies = await posted('loci memory');
  assert.ok(!bodies.some((b) => b[0] === '/ingest'));
});

test('opening a session and ingesting a message both say which folder the project is', async () => {
  const [open, , ingest] = await posted('open a PR please');
  for (const [, body] of [open, ingest]) {
    assert.strictEqual(typeof body.projectPath, 'string');
    assert.strictEqual(typeof body.isGit, 'boolean');
    assert.ok('gitRemote' in body);
  }
});
