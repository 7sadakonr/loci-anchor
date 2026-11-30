import test from 'node:test';
import assert from 'node:assert/strict';
import { parseCommand, runCommand } from '../../../src/hooks/lib/commands.js';

for (const [input, expected] of [
  ['loci', { name: 'help' }],
  ['  Loci Help ', { name: 'help' }],
  ['loci find ติดตั้ง คำสั่ง', { name: 'find', query: 'ติดตั้ง คำสั่ง' }],
  ['loci memory', { name: 'memory' }],
  ['loci show #12', { name: 'show', id: 12 }],
  ['loci edit 12 new text  here', { name: 'edit', id: 12, text: 'new text  here' }],
  ['loci rm 12 #15 12', { name: 'rm', ids: [12, 15] }],
  ['loci forget 12', { name: 'forget', id: 12 }],
  ['loci status', { name: 'status' }],
  ['loci compress', { name: 'compress' }],
  ['loci reindex', { name: 'reindex' }],
]) {
  test(`parseCommand understands "${input.trim()}"`, () => {
    assert.deepStrictEqual(parseCommand(input), expected);
  });
}

// Anything else is an ordinary message and must reach Claude.
for (const input of [
  'loci ทำงานยังไง', 'loci show me how it works', 'loci rm old notes', 'loci find', 'loci edit 12',
  'loci status?', 'please run loci status', 'locis', 'loci rm 1\nand then explain', 'Loci Anchor is slow', '',
  undefined,
]) {
  test(`parseCommand leaves ${JSON.stringify(input)} for Claude`, () => {
    assert.strictEqual(parseCommand(input), null);
  });
}

const row = (id, extra = {}) => ({
  id, text: `memory ${id}`, file: 'src/a.js', kind: 'capture', status: 'open', ts: '2026-11-30T02:00:00.000Z', ...extra,
});

/** Runs a command against a fake worker; `routes` maps a path to its reply. */
async function run(input, routes = {}) {
  const calls = [];
  const reply = (url, body) => {
    const { pathname, searchParams } = new URL(url);
    calls.push({ pathname, params: Object.fromEntries(searchParams), body });
    const route = routes[pathname];
    return typeof route === 'function' ? route(searchParams, body) : route ?? {};
  };
  const output = await runCommand(parseCommand(input), {
    projectSlug: () => 'demo',
    get: async (url) => reply(url),
    post: async (url, body) => reply(url, body),
  });
  return { output, calls };
}

test('help lists every command', async () => {
  const { output } = await run('loci');
  for (const name of ['find', 'memory', 'show', 'edit', 'rm', 'status', 'compress', 'reindex']) {
    assert.match(output, new RegExp(`loci ${name}`));
  }
});

test('find lists matches for this project with a next step', async () => {
  const { output, calls } = await run('loci find ติดตั้ง', {
    '/search': [row(62, { kind: 'decision', text: 'Install is one\ncommand' })],
  });
  assert.deepStrictEqual(calls[0].params, { projectSlug: 'demo', q: 'ติดตั้ง' });
  assert.match(output, /#62\s+◆\s+Nov 30\s+a\.js › Install is one command/);
  assert.match(output, /loci show 62/);
});

test('find explains what to try when nothing matches', async () => {
  const { output } = await run('loci find zzz', { '/search': [] });
  assert.match(output, /No memory matches/);
  assert.match(output, /loci reindex/);
});

test('memory shows the 20 newest', async () => {
  const observations = Array.from({ length: 30 }, (_, i) => row(100 - i));
  const { output } = await run('loci memory', { '/context': { observations } });
  assert.strictEqual(output.match(/#\d+/g).filter((m) => m !== '#').length >= 20, true);
  assert.ok(output.includes('#81') && !output.includes('#80'));
});

test('show prints the full text, or says the id is not in this project', async () => {
  const full = 'long '.repeat(60).trim();
  const found = await run('loci show 12', { '/observations': [row(12, { text: full, keywords: 'kw' })] });
  assert.ok(found.output.includes(full));
  assert.deepStrictEqual(found.calls[0].params, { ids: '12', projectSlug: 'demo' });
  const missing = await run('loci show 99', { '/observations': [] });
  assert.match(missing.output, /#99.*not found/);
});

test('edit shows the previous text so it can be restored', async () => {
  const { output, calls } = await run('loci edit 12 better words', {
    '/observations/edit': { updated: true, previous: 'old words' },
  });
  assert.deepStrictEqual(calls[0].body, { id: 12, projectSlug: 'demo', text: 'better words' });
  assert.match(output, /old words/);
  const missing = await run('loci edit 99 x', { '/observations/edit': { updated: false } });
  assert.match(missing.output, /#99.*not found/);
});

test('rm deletes only ids found in this project, echoes them, and says raw data stays', async () => {
  const { output, calls } = await run('loci rm 12 99', {
    '/observations': [row(12, { text: 'doomed' })],
    '/forget': { deleted: true },
  });
  assert.deepStrictEqual(calls.filter((c) => c.pathname === '/forget').map((c) => c.body), [{ id: 12 }]);
  assert.match(output, /Deleted #12[\s\S]*doomed/);
  assert.match(output, /#99.*not found/);
  assert.match(output, /tool data/);
});

test('status, compress and reindex report what happens', async () => {
  const status = await run('loci status', { '/stats': { lastCaptureAt: null, pending: 3, missingKeywords: 7 } });
  assert.match(status.output, /up[\s\S]*pending: 3[\s\S]*7/);
  const compress = await run('loci compress');
  assert.deepStrictEqual(compress.calls[0].body, { projectSlug: 'demo', background: true });
  const reindex = await run('loci reindex', { '/reindex': { pending: 7 } });
  assert.match(reindex.output, /7/);
});

test('a command reports a worker error instead of throwing', async () => {
  const output = await runCommand({ name: 'memory' }, {
    projectSlug: () => 'demo',
    get: async () => { throw new Error('ECONNREFUSED'); },
    post: async () => ({}),
  });
  assert.match(output, /could not reach the Loci worker/i);
});
