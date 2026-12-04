import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile as nodeExecFile } from 'node:child_process';
import { runClaude, setModelSource } from '../../src/worker/claude-cli.js';
import { LOCI_INTERNAL_ENV_VAR } from '../../src/hooks/lib/internal-guard.js';

function fakeChild() {
  const written = [];
  return {
    stdin: {
      on: () => {},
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
  assert.deepStrictEqual(capturedArgs.slice(0, -1), [
    '-p', '--safe-mode', '--tools', '', '--strict-mcp-config', '--disable-slash-commands',
    '--no-session-persistence', '--model', modelOf(capturedArgs), '--system-prompt',
  ]);
  assert.ok(capturedArgs.at(-1).length > 0 && !capturedArgs.at(-1).includes('\n'));
  assert.ok(!capturedArgs.some((a) => a.includes('huge prompt')));
  assert.deepStrictEqual(child.written, ['a huge prompt'.repeat(100)]);
  assert.strictEqual(capturedOpts.timeout, 90_000);
});

test('runClaude marks its child with LOCI_INTERNAL=1 so a nested claude -p never re-triggers Loci\'s own hooks', async () => {
  let capturedOpts;
  const child = fakeChild();
  const fakeExecFile = (cmd, args, opts, cb) => {
    capturedOpts = opts;
    cb(null, 'ok', '');
    return child;
  };

  await runClaude('x', { execFile: fakeExecFile });

  assert.strictEqual(capturedOpts.env[LOCI_INTERNAL_ENV_VAR], '1');
  // Must still carry the rest of the parent environment (PATH, auth, etc.)
  assert.ok(Object.keys(capturedOpts.env).length > 1);
});

test('runClaude rejects when the underlying process errors (e.g. a timeout kill)', async () => {
  const fakeExecFile = (cmd, args, opts, cb) => {
    cb(new Error('Command timed out'), '', '');
    return fakeChild();
  };

  await assert.rejects(() => runClaude('x', { execFile: fakeExecFile }), /timed out/);
});

/** Records every call; `results` gives each call's [err, stdout, stderr] in turn. */
function recorder(results) {
  const calls = [];
  const execFile = (cmd, args, opts, cb) => {
    const child = fakeChild();
    calls.push({ args, opts, child });
    const result = results[calls.length - 1];
    // Real execFile calls back after returning the child.
    queueMicrotask(() => cb(...result));
    return child;
  };
  return { calls, execFile };
}

const modelOf = (args) => args[args.indexOf('--model') + 1];

for (const [name, env, expected] of [
  ['uses haiku by default', {}, 'haiku'],
  ['uses LOCI_MODEL when set', { LOCI_MODEL: 'sonnet' }, 'sonnet'],
  ['falls back to haiku when LOCI_MODEL is empty', { LOCI_MODEL: '' }, 'haiku'],
]) {
  test(`runClaude ${name}`, async () => {
    const { calls, execFile } = recorder([[null, 'ok', '']]);
    await runClaude('x', { execFile, env });
    assert.strictEqual(modelOf(calls[0].args), expected);
  });
}

test('runClaude retries without the new flags, still saving no session, when the CLI rejects one', async () => {
  const { calls, execFile } = recorder([
    [new Error('Command failed'), '', "error: unknown option '--safe-mode'"],
    [null, 'ok', ''],
  ]);

  assert.strictEqual(await runClaude('the prompt', { execFile, env: {}, warn: () => {} }), 'ok');
  assert.strictEqual(calls.length, 2);
  assert.deepStrictEqual(calls[1].args, ['-p', '--no-session-persistence']);
  assert.deepStrictEqual(calls.map((c) => c.child.written), [['the prompt'], ['the prompt']]);
  assert.strictEqual(calls[1].opts.env[LOCI_INTERNAL_ENV_VAR], '1');
});

test('runClaude does not retry other failures', async () => {
  const { calls, execFile } = recorder([[new Error('Command timed out'), '', '']]);
  await assert.rejects(() => runClaude('x', { execFile, env: {} }), /timed out/);
  assert.strictEqual(calls.length, 1);
});

test('runClaude survives an old CLI that exits before reading a large prompt', async () => {
  // A real child process: only a real pipe breaks (EPIPE) when it goes unread.
  const oldCli = `
    if (process.argv.includes('--safe-mode')) {
      process.stderr.write("error: unknown option '--safe-mode'");
      process.exit(1);
    }
    let length = 0;
    process.stdin.on('data', (chunk) => (length += chunk.length));
    process.stdin.on('end', () => process.stdout.write(String(length)));
  `;
  const execFile = (cmd, args, opts, cb) => nodeExecFile(process.execPath, ['-e', oldCli, '--', ...args], opts, cb);
  const prompt = 'x'.repeat(1024 * 1024);

  assert.strictEqual(await runClaude(prompt, { execFile, warn: () => {} }), String(prompt.length));
});

test('runClaude warns once that an old CLI makes calls cost far more', async () => {
  const rejected = [new Error('Command failed'), '', "error: unknown option '--safe-mode'\nmore detail"];
  const { execFile } = recorder([rejected, [null, 'ok', ''], rejected, [null, 'ok', '']]);
  const warnings = [];
  const warn = (message) => warnings.push(message);

  await runClaude('one', { execFile, env: {}, warn });
  await runClaude('two', { execFile, env: {}, warn });

  assert.strictEqual(warnings.length, 1);
  assert.match(warnings[0], /unknown option '--safe-mode'/);
  assert.match(warnings[0], /more tokens.*Update Claude Code/);
  assert.ok(!warnings[0].includes('\n'));
});

test('runClaude does not warn when the new flags work, or when something else fails', async () => {
  const { execFile } = recorder([[null, 'ok', ''], [new Error('Command timed out'), '', '']]);
  const warnings = [];
  const deps = { execFile, env: {}, warn: (message) => warnings.push(message) };

  await runClaude('one', deps);
  await assert.rejects(() => runClaude('two', deps), /timed out/);

  assert.deepStrictEqual(warnings, []);
});

test('runClaude never hands its child another session\'s handles, on either attempt', async () => {
  const { calls, execFile } = recorder([[new Error('Command failed'), '', "error: unknown option '--tools'"], [null, 'ok', '']]);
  await runClaude('x', { execFile, env: { PATH: '/bin', CLAUDE_CODE_MESSAGING_TOKEN: 'secret' }, warn: () => {} });
  for (const { opts } of calls) assert.deepStrictEqual(opts.env, { PATH: '/bin', [LOCI_INTERNAL_ENV_VAR]: '1' });
});

test('a failed call says why, in one line and without repeating the command', async () => {
  const cases = [
    [Object.assign(new Error('Command failed: claude -p --long-flags'), { code: 1 }), 'Usage limit reached\nresets at 5pm', '', 'claude -p failed (1): Usage limit reached resets at 5pm'],
    [Object.assign(new Error('Command failed: claude -p'), { code: 1 }), 'partial', 'API Error: 401', 'claude -p failed (1): API Error: 401'],
    [Object.assign(new Error('Command failed: claude -p'), { killed: true }), '', '', 'claude -p failed (timed out)'],
    [Object.assign(new Error('spawn claude ENOENT'), { code: 'ENOENT' }), '', '', 'claude -p failed (ENOENT): spawn claude ENOENT'],
  ];
  for (const [error, stdout, stderr, message] of cases) {
    const { execFile } = recorder([[error, stdout, stderr]]);
    await assert.rejects(runClaude('x', { execFile }), (err) => err.message === message && err.killed === error.killed);
  }
});

test('a long failure report is cut short', async () => {
  const { execFile } = recorder([[new Error('Command failed'), '', 'x'.repeat(5000)]]);
  await assert.rejects(runClaude('x', { execFile }), (err) => err.message.length < 400);
});

for (const [name, env, chosen, expected] of [
  ['uses the model chosen on the web page', {}, 'sonnet', 'sonnet'],
  ['puts LOCI_MODEL before the choice on the web page', { LOCI_MODEL: 'opus' }, 'sonnet', 'opus'],
]) {
  test(`runClaude ${name}`, async () => {
    const { calls, execFile } = recorder([[null, 'ok', '']]);
    setModelSource(() => chosen);
    try {
      await runClaude('x', { execFile, env });
    } finally {
      setModelSource(null);
    }
    assert.strictEqual(modelOf(calls[0].args), expected);
  });
}
