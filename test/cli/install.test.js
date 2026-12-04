import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { runInstall } from '../../src/cli/install.js';
import { runCli } from '../../src/cli/loci.js';

function fake(fail = () => null) {
  const calls = [];
  const lines = [];
  return {
    calls,
    lines,
    deps: {
      run: (args) => {
        calls.push(args.join(' '));
        const error = fail(args);
        if (error) throw error;
      },
      log: (line) => lines.push(line),
    },
  };
}

const ONE_STEP = 'plugin install loci-anchor --marketplace 7sadakonr/loci-anchor';
const TWO_STEPS = ['plugin marketplace add 7sadakonr/loci-anchor', 'plugin install loci-anchor@loci-anchor'];

test('installs the plugin in one claude command, after saying what it will do', () => {
  const f = fake();
  assert.strictEqual(runInstall(f.deps), true);
  assert.deepStrictEqual(f.calls, [ONE_STEP]);
  assert.match(f.lines[0], /quota[\s\S]*#before-you-install/);
  assert.match(f.lines.at(-1), /new Claude Code session/);
});

test('falls back to two commands when claude does not accept --marketplace', () => {
  const f = fake((args) => (args.includes('--marketplace') ? new Error('unknown option') : null));
  assert.strictEqual(runInstall(f.deps), true);
  assert.deepStrictEqual(f.calls, [ONE_STEP, ...TWO_STEPS]);
});

test('says to install Claude Code when there is no claude command', () => {
  const f = fake(() => Object.assign(new Error('spawn claude ENOENT'), { code: 'ENOENT' }));
  assert.strictEqual(runInstall(f.deps), false);
  assert.strictEqual(f.calls.length, 1);
  assert.match(f.lines.at(-1), /Claude Code/);
  assert.match(f.lines.at(-1), /not found/);
});

test('reports failure and the commands to run by hand when both ways fail', () => {
  const f = fake(() => new Error('boom'));
  assert.strictEqual(runInstall(f.deps), false);
  assert.match(f.lines.at(-1), /claude plugin marketplace add 7sadakonr\/loci-anchor/);
});

test('loci install runs the installer', async () => {
  const f = fake();
  await runCli(['install'], f.deps);
  assert.deepStrictEqual(f.calls, [ONE_STEP]);
});

// npm publish silently removes a bin path that starts with "./", and npx then has nothing to run.
test('package.json keeps the loci bin when published to npm', () => {
  const pkg = JSON.parse(fs.readFileSync(new URL('../../package.json', import.meta.url), 'utf8'));
  assert.deepStrictEqual(pkg.bin, { loci: 'src/cli/loci.js' });
});
