import test from 'node:test';
import assert from 'node:assert/strict';
import { handleSessionStart } from '../../src/hooks/session-start.js';
import { fakeHookInput } from '../helpers/fake-hook-input.js';
import { LOCI_INTERNAL_ENV_VAR } from '../../src/hooks/lib/internal-guard.js';

const sampleObs = {
  id: 1, file: 'f.ts', ts: '2026-11-28T09:00:00+07:00', kind: 'capture', status: 'open', source: 'direct', text: 'x', plan_ref: null,
};

test('handleSessionStart returns banner + context built from the worker response', async () => {
  const out = await handleSessionStart(fakeHookInput({}), {
    ensureWorkerRunning: async () => true,
    get: async () => ({ observations: [sampleObs] }),
  });
  assert.strictEqual(out.hookSpecificOutput.hookEventName, 'SessionStart');
  assert.ok(out.systemMessage.length > 0);
  assert.ok(out.hookSpecificOutput.additionalContext.length > 0);
});

test('handleSessionStart folds the worker\'s recentSessions (session summaries) into additionalContext', async () => {
  const out = await handleSessionStart(fakeHookInput({}), {
    ensureWorkerRunning: async () => true,
    get: async () => ({
      observations: [sampleObs],
      recentSessions: [{ id: 's1', endedAt: '2026-11-28T09:30:00Z', summary: 'Fixed the login bug.' }],
    }),
  });
  assert.ok(out.hookSpecificOutput.additionalContext.includes('Fixed the login bug.'));
});

test('handleSessionStart installs ~/.loci/RULES-AND-TOOLS.md so the banner\'s pointer line is not a dead link', async () => {
  let installCalledWith = null;
  await handleSessionStart(fakeHookInput({}), {
    ensureWorkerRunning: async () => true,
    get: async () => ({ observations: [sampleObs] }),
    installRulesFile: (...args) => { installCalledWith = args; },
  });
  assert.ok(installCalledWith !== null);
});

test('handleSessionStart degrades silently (empty context, no systemMessage) when the worker is unreachable', async () => {
  const out = await handleSessionStart(fakeHookInput({}), {
    ensureWorkerRunning: async () => false,
    get: async () => { throw new Error('down'); },
  });
  assert.strictEqual(out.hookSpecificOutput.additionalContext, '');
  assert.strictEqual(out.systemMessage, undefined);
});

test('handleSessionStart is a no-op (empty context) for a claude -p session Loci itself spawned', async () => {
  let called = false;
  const out = await handleSessionStart(fakeHookInput({}), {
    env: { [LOCI_INTERNAL_ENV_VAR]: '1' },
    ensureWorkerRunning: async () => { called = true; return true; },
    get: async () => { called = true; return { observations: [] }; },
  });
  assert.strictEqual(called, false);
  assert.strictEqual(out.hookSpecificOutput.additionalContext, '');
});

test('handleSessionStart records the starting model and shows preferences', async () => {
  const bodies = [];
  const result = await handleSessionStart(
    { cwd: process.cwd(), session_id: 's1', model: 'claude-opus' },
    {
      ensureWorkerRunning: async () => true,
      installRulesFile: () => {},
      post: async (url, body) => bodies.push(body),
      get: async () => ({ observations: [], preferences: { approved: [{ id: 1, text: 'Answer in Thai' }], pending: [] } }),
    }
  );
  assert.deepStrictEqual(bodies, [{ sessionId: 's1', kind: 'session_start', model: 'claude-opus' }]);
  assert.match(result.hookSpecificOutput.additionalContext, /Answer in Thai/);
});

test('SessionStart passes on how many instruction changes are waiting', async () => {
  const result = await handleSessionStart(
    { cwd: process.cwd(), session_id: 's' },
    { env: {}, ensureWorkerRunning: async () => true, installRulesFile: () => {}, get: async () => ({ observations: [], waiting: 1 }) }
  );
  assert.match(result.systemMessage, /1 instruction change waiting/);
});

const startWith = (input) =>
  handleSessionStart(
    { cwd: process.cwd(), session_id: 's', ...input },
    {
      env: {},
      ensureWorkerRunning: async () => true,
      installRulesFile: () => {},
      get: async () => ({ observations: [sampleObs], instructions: [{ ...sampleObs, id: 2, kind: 'instruction', text: 'Answer in Thai' }] }),
    }
  );

test('after a compaction the box stays hidden but Claude still gets the standing instructions', async () => {
  const out = await startWith({ source: 'compact' });
  assert.ok(!('systemMessage' in out));
  assert.match(out.hookSpecificOutput.additionalContext, /Answer in Thai/);
});

test('opening, resuming or clearing a session shows the box, as does an input without a source', async () => {
  for (const source of ['startup', 'resume', 'clear', undefined]) {
    const out = await startWith({ source });
    assert.ok(out.systemMessage.length > 0, String(source));
  }
});

for (const [source, asks] of [['startup', true], ['compact', false]]) {
  test(`handleSessionStart ${asks ? 'asks' : 'does not ask'} for titles on ${source}`, async () => {
    let seen = '';
    await handleSessionStart(fakeHookInput({ source }), {
      ensureWorkerRunning: async () => true,
      get: async (url) => { seen = url; return { observations: [] }; },
      installRulesFile: () => {},
    });
    assert.strictEqual(new URL(seen).searchParams.get('fillTitles') === '1', asks);
  });
}
