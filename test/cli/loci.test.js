import test from 'node:test';
import assert from 'node:assert/strict';
import { runCli } from '../../src/cli/loci.js';
import { resolveProjectSlug } from '../../src/hooks/lib/project.js';

test('loci status prints worker reachability and last-capture time', async () => {
  const out = await runCli(['status'], {
    get: async () => ({ workerUp: true, lastCaptureAt: '2026-11-28T09:00:00+07:00', pending: 0 }),
  });
  assert.ok(out.includes('up'));
});

test('loci status reports the worker as down when it cannot be reached', async () => {
  const out = await runCli(['status'], {
    get: async () => { throw new Error('ECONNREFUSED'); },
  });
  assert.ok(out.includes('down'));
});

test('loci forget <id> calls POST /forget with that id', async () => {
  const calls = [];
  await runCli(['forget', '42'], {
    post: async (url, body) => { calls.push(body); return {}; },
    resolveSlug: () => 'demo',
  });
  assert.deepStrictEqual(calls[0], { id: 42, projectSlug: 'demo' });
});

test('loci compress calls POST /compress for the current project', async () => {
  const calls = [];
  await runCli(['compress'], {
    post: async (url, body) => { calls.push(body); return {}; },
    resolveSlug: () => 'demo',
  });
  assert.strictEqual(calls[0].projectSlug, 'demo');
});

test('loci forget <id> says so when there was nothing to delete', async () => {
  const out = await runCli(['forget', '42'], { post: async () => ({ deleted: false }) });
  assert.match(out, /no observation #42/);
});

test('loci ui points the page at the project of the current folder', async () => {
  const opened = [];
  await runCli(['ui'], { post: async () => ({ ticket: 'abc' }), open: (url) => (opened.push(url), true) });
  const params = new URLSearchParams(new URL(opened[0]).hash.slice(1));
  assert.strictEqual(params.get('p'), resolveProjectSlug(process.cwd()).slug);
});
