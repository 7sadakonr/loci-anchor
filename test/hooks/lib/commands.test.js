import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { parseCommand, runCommand, MENU_VERBS, browserCommand } from '../../../src/hooks/lib/commands.js';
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
  ['loci restore #12', { name: 'restore', id: 12 }],
  ['loci resolve 12 NEW', { name: 'resolve', id: 12, choice: 'new' }],
  ['loci resolve #12 both', { name: 'resolve', id: 12, choice: 'both' }],
  ['loci dedupe', { name: 'dedupe' }],
]) {
  test(`parseCommand understands "${input.trim()}"`, () => {
    assert.deepStrictEqual(parseCommand(input), expected);
  });
}

// Anything else is an ordinary message and must reach Claude.
for (const input of [
  'loci ทำงานยังไง', 'loci show me how it works', 'loci rm old notes', 'loci find', 'loci edit 12',
  'loci status?', 'please run loci status', 'locis', 'loci rm 1\nand then explain', 'Loci Anchor is slow', '',
  undefined, 'loci restore p3', 'loci restore the backup', 'loci resolve 12', 'loci resolve 12 maybe',
  'loci dedupe this list',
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
  for (const name of ['find', 'memory', 'show', 'edit', 'rm', 'status', 'compress', 'reindex', 'restore', 'resolve', 'dedupe']) {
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
  const project = () => ({ projectSlug: 'demo', projectPath: '/d/demo', isGit: true });
  const opened = [];
  const ok = await runCommand({ name: 'ui' }, { post, project, open: (url) => (opened.push(url), true) });
  const link = `${BASE_URL}/#t=abc123&p=demo`;
  assert.deepStrictEqual(posted, [`${BASE_URL}/ui/ticket`]);
  assert.deepStrictEqual(opened, [link]);
  assert.match(ok, /Opened/);
  assert.ok(ok.includes(link), ok);
  const printed = await runCommand({ name: 'ui' }, { post, project, open: () => false });
  assert.ok(printed.includes(`Loci viewer: ${link}`), printed);
});

test('loci ui in a plain folder also says where the folder is', async () => {
  const opened = [];
  await runCommand({ name: 'ui' }, {
    post: async () => ({ ticket: 'abc123' }),
    project: () => ({ projectSlug: 'd-my-notes', projectPath: '/d/my notes&more', isGit: false }),
    open: (url) => (opened.push(url), true),
  });
  const params = new URLSearchParams(new URL(opened[0]).hash.slice(1));
  assert.deepStrictEqual(Object.fromEntries(params), { t: 'abc123', p: 'd-my-notes', d: '/d/my notes&more' });
});

test('loci ui says which session it was typed in', async () => {
  const opened = [];
  await runCommand({ name: 'ui' }, {
    post: async () => ({ ticket: 'abc123' }),
    project: () => ({ projectSlug: 'demo', projectPath: '/d/demo', isGit: true }),
    sessionId: 'abc-1',
    open: (url) => (opened.push(url), true),
  });
  assert.deepStrictEqual(opened, [`${BASE_URL}/#t=abc123&p=demo&s=abc-1`]);
});

test('the link reaches the browser whole, through the Windows shell too', () => {
  const url = 'http://127.0.0.1:1/#t=a&p=b&d=c';
  assert.deepStrictEqual(browserCommand(url, 'darwin'), ['open', [url]]);
  assert.deepStrictEqual(browserCommand(url, 'linux'), ['xdg-open', [url]]);
  assert.deepStrictEqual(browserCommand(url, 'win32'), ['cmd', ['/c', 'start', '', 'http://127.0.0.1:1/#t=a^&p=b^&d=c']]);
});

test('forget only asks to delete within this project', async () => {
  const { calls } = await run('loci forget 12', { '/forget': { deleted: true } });
  assert.deepStrictEqual(calls[0].body, { id: 12, projectSlug: 'demo' });
});

test('restore reports what came back, or why nothing did', async () => {
  const done = await run('loci restore 12', { '/restore': { restored: true, text: 'token auth' } });
  assert.deepStrictEqual(done.calls[0].body, { id: 12, projectSlug: 'demo' });
  assert.match(done.output, /Restored #12[\s\S]*token auth/);
  const waiting = await run('loci restore 12', { '/restore': { restored: false, problem: 'waiting' } });
  assert.match(waiting.output, /loci resolve 12 new\|old\|both/);
  const used = await run('loci restore 12', { '/restore': { restored: false, problem: 'in-use' } });
  assert.match(used.output, /already in use/);
  const gone = await run('loci restore 12', { '/restore': { restored: false, problem: 'not-found' } });
  assert.match(gone.output, /#12 not found/);
});

test('restore of an instruction says what now waits for a decision', async () => {
  const back = await run('loci restore 12', { '/restore': { restored: true, text: 'answer in English', waitingOn: 5 } });
  assert.match(back.output, /#12[\s\S]*answer in English[\s\S]*waiting for your decision again[\s\S]*loci resolve 12 new\|old\|both/);
  const older = await run('loci restore 2', { '/restore': { restored: true, text: 'answer in Thai', reopened: 6 } });
  assert.match(older.output, /Restored #2: answer in Thai[\s\S]*#6 now waits[\s\S]*loci resolve 6 new\|old\|both/);
});

test('resolve says which instruction Claude follows now', async () => {
  const reply = { '/resolve': { resolved: true, text: 'answer in English', otherId: 5, otherText: 'answer in Thai' } };
  const chosen = await run('loci resolve 12 new', reply);
  assert.deepStrictEqual(chosen.calls[0].body, { id: 12, choice: 'new', projectSlug: 'demo' });
  assert.match(chosen.output, /Using #12: answer in English[\s\S]*set aside #5: answer in Thai[\s\S]*loci restore 5/);
  const kept = await run('loci resolve 12 old', reply);
  assert.match(kept.output, /Keeping #5: answer in Thai[\s\S]*set aside #12: answer in English[\s\S]*loci restore 12/);
  const both = await run('loci resolve 12 both', reply);
  assert.match(both.output, /both[\s\S]*#12[\s\S]*#5/i);
  const settled = await run('loci resolve 12 new', { '/resolve': { resolved: false, problem: 'not-waiting' } });
  assert.match(settled.output, /#12 is not waiting/);
});

test('dedupe lists the copies it set aside', async () => {
  const some = await run('loci dedupe', { '/dedupe': { pairs: [{ id: 3, kept: 9, text: 'same note' }] } });
  assert.deepStrictEqual(some.calls[0].body, { projectSlug: 'demo' });
  assert.match(some.output, /#3 .*#9[\s\S]*same note[\s\S]*loci restore/);
  const many = await run('loci dedupe', { '/dedupe': { pairs: Array.from({ length: 30 }, (_, i) => ({ id: i + 1, kept: 99, text: 't' })) } });
  assert.match(many.output, /30[\s\S]*10 more/);
  const none = await run('loci dedupe', { '/dedupe': { pairs: [] } });
  assert.match(none.output, /No repeated memories/);
});

test('status shows instructions waiting for a decision and what was set aside', async () => {
  const { output, calls } = await run('loci status', {
    '/stats': {
      pending: 0,
      waiting: [{ id: 12, text: 'answer in English', otherId: 5, otherText: 'answer in Thai' }],
      setAside: { count: 7, recent: [{ id: 3, by: 9, reason: 'duplicate', text: 'same note' }] },
    },
  });
  assert.deepStrictEqual(calls[0].params, { projectSlug: 'demo' });
  assert.match(output, /#12 answer in English[\s\S]*#5 answer in Thai[\s\S]*loci resolve 12 new\|old\|both/);
  assert.match(output, /set aside: 7[\s\S]*#3[\s\S]*repeats #9/);
});

test('show says why a memory is out of use and how to change that', async () => {
  const shown = async (extra) => (await run('loci show 12', { '/observations': [row(12, extra)] })).output;
  assert.match(await shown({ superseded_by: 9, superseded_reason: 'replaced' }), /replaced by #9[\s\S]*loci restore 12/);
  assert.match(await shown({ superseded_by: 9, superseded_reason: 'duplicate' }), /repeats #9[\s\S]*loci restore 12/);
  assert.match(await shown({ superseded_by: 12, superseded_reason: 'rejected' }), /turned down[\s\S]*loci restore 12/);
  const turnedDown = await shown({ superseded_by: 12, superseded_reason: 'rejected', conflicts_with: 5 });
  assert.match(turnedDown, /turned down[\s\S]*loci restore 12/);
  assert.doesNotMatch(turnedDown, /waiting/);
  assert.match(await shown({ conflicts_with: 5 }), /conflicts with #5[\s\S]*loci resolve 12 new\|old\|both/);
  assert.doesNotMatch(await shown({}), /restore|resolve/);
});

test('status says whether searching by meaning is on, and why not', async () => {
  const stats = (semantic) => ({ '/stats': { lastCaptureAt: null, pending: 0, missingKeywords: 0, semantic } });
  const on = await run('loci status', stats({ on: true, model: 'bge-m3', indexed: 120, total: 420 }));
  assert.match(on.output, /semantic search: on \(bge-m3, 120\/420 indexed\)/);
  const off = await run('loci status', stats({ on: false, model: 'bge-m3', reason: 'Ollama not found' }));
  assert.match(off.output, /semantic search: off \(Ollama not found; words only\)/);
  assert.doesNotMatch((await run('loci status', stats(undefined))).output, /semantic/);
});
