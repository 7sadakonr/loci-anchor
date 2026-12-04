import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { answer } from '../../src/hooks/answer-command.js';
import { ARGUMENTS } from '../../src/hooks/lib/commands.js';

const up = { ensureWorkerRunning: async () => true };

test('a loci command is answered with its text', async () => {
  const out = await answer({ prompt: '/loci status', cwd: '/tmp' }, { ...up, get: async () => ({ pending: 0 }) });
  assert.equal(out.handled, true);
  assert.match(out.text, /worker: up/);
});

test('the session id reaches the link of loci ui', async () => {
  const opened = [];
  await answer({ prompt: '/loci ui', cwd: '/tmp', session_id: 'abc-1' }, { ...up, post: async () => ({ ticket: 't' }), open: (url) => (opened.push(url), true) });
  assert.match(opened[0], /&s=abc-1/);
});

test('anything else is left alone and nothing is posted', async () => {
  let touched = false;
  const touch = async () => { touched = true; return true; };
  const out = await answer({ prompt: '/loci how does it work', cwd: '/tmp' }, { ensureWorkerRunning: touch, post: touch, get: touch });
  assert.deepEqual(out, { handled: false });
  assert.equal(touched, false);
});

test('the mod registers every menu command, with the arguments it expects', () => {
  const source = fs.readFileSync(new URL('../../hooks/register.tsx', import.meta.url), 'utf8');
  const table = /const VERBS[^=]*= \{\n([\s\S]*?)\n\}/.exec(source)[1];
  const hints = [...table.matchAll(/^  (\w+): \{ description: '[^']+'(?:, argumentHint: '([^']+)')? \},$/gm)].map((m) => [m[1], m[2] ?? '']);
  assert.deepEqual(Object.fromEntries(hints), ARGUMENTS);
});
