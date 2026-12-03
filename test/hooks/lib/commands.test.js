import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { parseCommand, runCommand, MENU_VERBS } from '../../../src/hooks/lib/commands.js';
import { BASE_URL } from '../../../src/port.js';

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
  ['loci ui', { name: 'ui' }],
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
  assert.deepStrictEqual(calls.filter((c) => c.pathname === '/forget').map((c) => c.body), [{ id: 12, projectSlug: 'demo' }]);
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

for (const [input, expected] of [
  ['loci prefs', { name: 'prefs' }],
  ['loci add ตอบเป็นภาษาไทย', { name: 'add', text: 'ตอบเป็นภาษาไทย' }],
  ['loci ok p3 P4', { name: 'ok', ids: ['p3', 'p4'] }],
  ['loci no p3', { name: 'no', ids: ['p3'] }],
  ['loci learn on', { name: 'learn', on: true }],
  ['loci learn OFF', { name: 'learn', on: false }],
  ['loci show p3', { name: 'show', id: 'p3' }],
  ['loci edit p3 new', { name: 'edit', id: 'p3', text: 'new' }],
  ['loci rm p3 12', { name: 'rm', ids: ['p3', 12] }],
]) {
  test(`parseCommand understands "${input}"`, () => {
    assert.deepStrictEqual(parseCommand(input), expected);
  });
}

for (const input of ['loci ok', 'loci ok 12', 'loci no thanks', 'loci learn', 'loci learn more', 'loci forget p3']) {
  test(`parseCommand leaves "${input}" for Claude`, () => {
    assert.strictEqual(parseCommand(input), null);
  });
}

const pref = (id, status, sessions, text = `habit ${id}`) => ({ id, status, sessions, text });

test('prefs groups habits and shows how to answer the waiting ones', async () => {
  const { output } = await run('loci prefs', {
    '/prefs': {
      learning: true,
      preferences: [pref(1, 'approved', 0), pref(2, 'candidate', 1), pref(4, 'candidate', 3), pref(5, 'rejected', 2)],
    },
  });
  assert.match(output, /Learning: on[\s\S]*Waiting for approval[\s\S]*p4[\s\S]*3 sessions[\s\S]*loci ok p4/);
  assert.match(output, /Active[\s\S]*p1[\s\S]*Seen once[\s\S]*p2[\s\S]*Rejected[\s\S]*p5/);
});

test('prefs explains how to start when empty', async () => {
  const { output } = await run('loci prefs', { '/prefs': { learning: false, preferences: [] } });
  assert.match(output, /loci learn on/);
});

test('ok, no, add and learn call the worker and confirm', async () => {
  const ok = await run('loci ok p4 p9', {
    '/prefs/decide': (_, body) => (body.id === 4 ? { updated: true, text: 'habit four' } : { updated: false }),
  });
  assert.deepStrictEqual(ok.calls.map((c) => c.body), [{ id: 4, status: 'approved' }, { id: 9, status: 'approved' }]);
  assert.match(ok.output, /p4[\s\S]*habit four[\s\S]*p9 not found/);
  const no = await run('loci no p4', { '/prefs/decide': { updated: true, text: 'habit four' } });
  assert.strictEqual(no.calls[0].body.status, 'rejected');
  assert.match((await run('loci add be brief', { '/prefs/add': { id: 7 } })).output, /p7/);
  assert.match((await run('loci learn on', { '/learning': {} })).output, /on[\s\S]*claude/i);
  assert.match((await run('loci learn off', { '/learning': {} })).output, /off[\s\S]*deleted/i);
});

test('show, edit and rm work on preference ids', async () => {
  const prefs = { learning: true, preferences: [pref(3, 'candidate', 2, 'habit three')] };
  assert.match((await run('loci show p3', { '/prefs': prefs })).output, /p3[\s\S]*2 sessions[\s\S]*habit three/);
  assert.match((await run('loci show p8', { '/prefs': prefs })).output, /p8 not found/);
  const edit = await run('loci edit p3 better', { '/prefs/edit': { updated: true, previous: 'habit three' } });
  assert.deepStrictEqual(edit.calls[0].body, { id: 3, text: 'better' });
  assert.match(edit.output, /habit three/);
  const rm = await run('loci rm p3 12', {
    '/prefs/remove': { deleted: true, previous: 'habit three' },
    '/observations': [row(12, { text: 'doomed' })],
    '/forget': { deleted: true },
  });
  assert.match(rm.output, /Deleted p3: habit three[\s\S]*Deleted #12: doomed/);
});

test('help lists the learning commands', async () => {
  const { output } = await run('loci');
  for (const name of ['prefs', 'add', 'ok', 'no', 'learn']) assert.match(output, new RegExp(`loci ${name}`));
});

for (const [input, expected] of [
  ['/loci', { name: 'help' }],
  ['/loci-anchor:loci', { name: 'help' }],
  ['/loci find ติดตั้ง', { name: 'find', query: 'ติดตั้ง' }],
  ['/loci-anchor:find ติดตั้ง คำสั่ง', { name: 'find', query: 'ติดตั้ง คำสั่ง' }],
  ['/loci-anchor:memory ', { name: 'memory' }],
  ['/loci-anchor:rm 12 p3', { name: 'rm', ids: [12, 'p3'] }],
  ['/loci-anchor:learn on', { name: 'learn', on: true }],
  // Picked from the menu but incomplete or malformed: explain, don't ask Claude.
  ['/loci-anchor:find', { name: 'usage', verb: 'find' }],
  ['/loci-anchor:show twelve', { name: 'usage', verb: 'show' }],
  ['/loci-anchor:add one\ntwo', { name: 'usage', verb: 'add' }],
]) {
  test(`parseCommand understands ${JSON.stringify(input)}`, () => {
    assert.deepStrictEqual(parseCommand(input), expected);
  });
}

// `/loci <question>` is how the recall skill is asked something; other
// plugins' commands are none of Loci's business.
for (const input of ['/loci why did we pick sqlite', '/find x', '/status', '/lociX', '/other:find x']) {
  test(`parseCommand leaves ${input} alone`, () => {
    assert.strictEqual(parseCommand(input), null);
  });
}

test('every command has a menu entry the model can never invoke, with usage text', async () => {
  const dir = new URL('../../../commands/', import.meta.url);
  const verbs = fs.readdirSync(dir).map((file) => file.replace(/\.md$/, '')).sort();
  assert.deepStrictEqual(verbs, [...MENU_VERBS].sort());
  for (const verb of verbs) {
    const file = fs.readFileSync(new URL(`${verb}.md`, dir), 'utf8');
    assert.match(file, /^---\ndescription: .+\n(?:argument-hint: .+\n)?disable-model-invocation: true\n---\n/, verb);
    assert.ok(file.includes(`/loci-anchor:${verb}`), verb);
    const { output } = await run(`/loci-anchor:${verb} one\ntwo`);
    assert.match(output, new RegExp(`Usage: /loci-anchor:${verb}`));
  }
});

test('help mentions the slash menu', async () => {
  assert.match((await run('/loci')).output, /\/loci/);
});

test('loci ui opens a one-time sign-in link and prints it, opened or not', async () => {
  const posted = [];
  const post = async (url) => (posted.push(url), { ticket: 'abc123' });
  const opened = [];
  const ok = await runCommand({ name: 'ui' }, { post, open: (url) => (opened.push(url), true) });
  assert.deepStrictEqual(posted, [`${BASE_URL}/ui/ticket`]);
  assert.deepStrictEqual(opened, [`${BASE_URL}/#t=abc123`]);
  assert.match(ok, /Opened/);
  assert.ok(ok.includes(`${BASE_URL}/#t=abc123`), ok);
  const printed = await runCommand({ name: 'ui' }, { post, open: () => false });
  assert.ok(printed.includes(`Loci viewer: ${BASE_URL}/#t=abc123`), printed);
});

test('forget only asks to delete within this project', async () => {
  const { calls } = await run('loci forget 12', { '/forget': { deleted: true } });
  assert.deepStrictEqual(calls[0].body, { id: 12, projectSlug: 'demo' });
});
