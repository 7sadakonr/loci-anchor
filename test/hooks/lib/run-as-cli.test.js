import test from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { runHookCli } from '../../../src/hooks/lib/run-as-cli.js';

function fakeStdout() {
  const chunks = [];
  return { write: (s) => chunks.push(s), text: () => chunks.join('') };
}

test('runHookCli reads JSON stdin, calls the handler, and writes its JSON result to stdout', async () => {
  const stdin = Readable.from(['{"session_id":"s1","cwd":"/tmp"}']);
  const stdout = fakeStdout();
  let receivedInput = null;

  await runHookCli(
    async (input) => {
      receivedInput = input;
      return { hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext: 'hi' } };
    },
    { stdin, stdout }
  );

  assert.deepStrictEqual(receivedInput, { session_id: 's1', cwd: '/tmp' });
  const written = JSON.parse(stdout.text());
  assert.strictEqual(written.hookSpecificOutput.additionalContext, 'hi');
});

test('runHookCli writes nothing when the handler returns undefined (e.g. PostToolUse/Stop)', async () => {
  const stdin = Readable.from(['{"session_id":"s1"}']);
  const stdout = fakeStdout();

  await runHookCli(async () => undefined, { stdin, stdout });

  assert.strictEqual(stdout.text(), '');
});

test('runHookCli tolerates empty/malformed stdin without throwing', async () => {
  const stdin = Readable.from(['']);
  const stdout = fakeStdout();
  let receivedInput = 'not-called';

  await runHookCli(
    async (input) => {
      receivedInput = input;
    },
    { stdin, stdout }
  );

  assert.deepStrictEqual(receivedInput, {});
});
