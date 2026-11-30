import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { handleModelSwitch } from '../../src/hooks/model-switch.js';
import { LOCI_INTERNAL_ENV_VAR } from '../../src/hooks/lib/internal-guard.js';

const input = { session_id: 's1', from_model: 'claude-opus', to_model: 'claude-sonnet', source: 'command' };

test('handleModelSwitch records the switch', async () => {
  const bodies = [];
  await handleModelSwitch(input, { ensureWorkerRunning: async () => true, post: async (url, body) => bodies.push(body) });
  assert.deepStrictEqual(bodies, [
    { sessionId: 's1', kind: 'model_switch', model: 'claude-sonnet', text: 'claude-opus → claude-sonnet (command)' },
  ]);
});

test('handleModelSwitch never throws and ignores Loci\'s own claude runs', async () => {
  await assert.doesNotReject(handleModelSwitch(input, {
    ensureWorkerRunning: async () => true, post: async () => { throw new Error('down'); },
  }));
  let called = false;
  await handleModelSwitch(input, {
    env: { [LOCI_INTERNAL_ENV_VAR]: '1' }, ensureWorkerRunning: async () => { called = true; return true; },
  });
  assert.strictEqual(called, false);
});

test('hooks.json registers PostModelSwitch', () => {
  const { hooks } = JSON.parse(fs.readFileSync(new URL('../../hooks/hooks.json', import.meta.url), 'utf8'));
  assert.match(hooks.PostModelSwitch[0].hooks[0].command, /model-switch\.js/);
});
