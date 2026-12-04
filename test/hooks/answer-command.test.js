import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { answer } from '../../src/hooks/answer-command.js';
import { MENU_VERBS } from '../../src/hooks/lib/commands.js';

const up = { ensureWorkerRunning: async () => true };

test('a loci command is answered with its text', async () => {
  const out = await answer({ prompt: '/loci status', cwd: '/tmp' }, { ...up, get: async () => ({ pending: 0 }) });
  assert.equal(out.handled, true);
  assert.match(out.text, /worker: up/);
});

test('anything else is left alone and nothing is posted', async () => {
  let touched = false;
  const touch = async () => { touched = true; return true; };
  const out = await answer({ prompt: '/loci how does it work', cwd: '/tmp' }, { ensureWorkerRunning: touch, post: touch, get: touch });
  assert.deepEqual(out, { handled: false });
  assert.equal(touched, false);
});

test('the mod hooks the skill and every menu command', () => {
  const source = fs.readFileSync(new URL('../../hooks/register.tsx', import.meta.url), 'utf8');
  const list = /const VERBS = \[([^\]]+)\]/.exec(source)[1];
  assert.deepEqual([...list.matchAll(/'(\w+)'/g)].map((m) => m[1]).sort(), [...MENU_VERBS].sort());
});
