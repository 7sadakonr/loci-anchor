import test from 'node:test';
import assert from 'node:assert/strict';
import { runClaude } from '../../src/worker/claude-cli.js';

function fakeChild() {
  const written = [];
  return {
    stdin: {
      write: (s) => written.push(s),
      end: () => {},
    },
    written,
  };
}

test('runClaude sends the prompt on the child\'s stdin, not as an argv element (avoids ARG_MAX/E2BIG on large prompts)', async () => {
  let capturedArgs;
  let capturedOpts;
  const child = fakeChild();
  const fakeExecFile = (cmd, args, opts, cb) => {
    capturedArgs = args;
    capturedOpts = opts;
    cb(null, 'ok output', '');
    return child;
  };

  const result = await runClaude('a huge prompt'.repeat(100), { execFile: fakeExecFile });

  assert.strictEqual(result, 'ok output');
  assert.deepStrictEqual(capturedArgs, ['-p']);
  assert.ok(!capturedArgs.some((a) => a.includes('huge prompt')));
  assert.deepStrictEqual(child.written, ['a huge prompt'.repeat(100)]);
  assert.ok(typeof capturedOpts.timeout === 'number' && capturedOpts.timeout > 0);
});

test('runClaude rejects when the underlying process errors (e.g. a timeout kill)', async () => {
  const fakeExecFile = (cmd, args, opts, cb) => {
    cb(new Error('Command timed out'), '', '');
    return fakeChild();
  };

  await assert.rejects(() => runClaude('x', { execFile: fakeExecFile }), /timed out/);
});
