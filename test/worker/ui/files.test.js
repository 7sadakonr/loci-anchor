import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { register } from '../../../src/worker/routes/ui.js';
import { testServer } from '../../helpers/test-server.js';

const UI = new URL('../../../src/worker/ui/', import.meta.url);
const read = (name) => fs.readFileSync(new URL(name, UI), 'utf8');
const html = read('index.html');
const linked = [...new Set([...html.matchAll(/(?:src|href)="\/ui\/([^"]+)"/g)].map((m) => m[1]))];
const scripts = linked.filter((name) => name.endsWith('.js'));
const tabs = [...html.matchAll(/data-tab="([a-z]+)"/g)].map((m) => m[1]);

// The page's scripts share one scope, as classic scripts do in the browser.
function page() {
  const nothing = () => {};
  const context = vm.createContext({
    document: { addEventListener: nothing },
    window: { addEventListener: nothing },
    localStorage: { getItem: () => null },
    URLSearchParams,
  });
  vm.runInContext(scripts.map(read).join('\n'), context);
  return (code) => vm.runInContext(code, context);
}

const TYPES = { js: /javascript/, css: /css/, svg: /image\/svg\+xml/ };

test('everything the page links to is served, and nothing in the folder is left out', async () => {
  const { server, baseUrl } = testServer(register);
  for (const name of linked) {
    const res = await fetch(`${baseUrl}/ui/${name}`);
    assert.equal(res.status, 200, name);
    assert.match(res.headers.get('content-type'), TYPES[name.split('.').pop()], name);
    assert.match(res.headers.get('content-security-policy'), /default-src 'self'/, name);
  }
  assert.deepEqual([...linked, 'index.html'].sort(), fs.readdirSync(UI).sort());
  server.close();
});

test('nothing in the page can turn remembered text into markup', () => {
  for (const name of scripts) {
    assert.doesNotMatch(read(name), /innerHTML|outerHTML|insertAdjacentHTML|document\.write|\beval\(|new Function/, name);
  }
});

test('nothing in the page needs the CSP relaxed', () => {
  assert.doesNotMatch(html, /\sstyle=|<style|\son[a-z]+=|<script(?![^>]*\ssrc=)/);
  for (const name of scripts) assert.doesNotMatch(read(name), /setAttribute\(\s*['"]style|cssText/, name);
});

test('every tab has a section and a loader', () => {
  assert.deepEqual([...tabs].sort(), ['habits', 'history', 'memory', 'settings']);
  assert.match(html, /<button data-tab="memory" class="on"/);
  const run = page();
  for (const name of tabs) {
    assert.match(html, new RegExp(`<section id="${name}"`), name);
    assert.equal(run(`typeof TABS.${name}.load`), 'function', name);
    assert.equal(run(`typeof TABS.${name}.hint`), 'string', name);
  }
});

test('the button and the suggestions share one picture, which is not a bell', () => {
  const pictures = [/id="habitsButton"[\s\S]*?<svg[^>]*>([\s\S]*?)<\/svg>/, /id="suggestions"[\s\S]*?<svg[^>]*>([\s\S]*?)<\/svg>/]
    .map((find) => html.match(find)[1]);
  assert.equal(pictures[0], pictures[1]);
  assert.doesNotMatch(html, /M6 9a6 6 0 0 1 12 0/);
});

const aside = () => html.slice(html.indexOf('<aside'), html.indexOf('</aside>'));

test('habits and settings are buttons beside the name, not rows or tabs of a project', () => {
  const projectTabs = html.slice(html.indexOf('<nav id="tabs"'), html.indexOf('</nav>'));
  const head = aside().slice(0, aside().indexOf('id="projects"'));
  const tools = [...head.matchAll(/<button[^>]*class="tool(?: labelled)?"[^>]*>[\s\S]*?<\/button>/g)].map((m) => m[0]);
  assert.deepEqual(tools.map((t) => t.match(/data-tab="([a-z]+)"/)[1]), ['habits', 'settings']);
  for (const tool of tools) {
    assert.match(tool, /aria-label="[^"]+"/);
    assert.match(tool, /title="[^"]+"/);
    assert.match(tool, /<svg[^>]*aria-hidden="true"/);
  }
  assert.match(tools[0], /id="waiting" hidden/);
  // A bell reads as a notification centre, so the habits button says what it is.
  assert.match(tools[0], /<\/svg>\s*<span>Habits<\/span>/);
  assert.doesNotMatch(head, /<h1>(?:(?!<\/h1>)[\s\S])*<button/);
  assert.doesNotMatch(aside(), /class="menu"|>Menu</);
  assert.deepEqual([...projectTabs.matchAll(/data-tab="([a-z]+)"/g)].map((m) => m[1]), ['memory', 'history']);
  assert.doesNotMatch(aside(), /<nav/);
});

test('no project is marked while the habits are shown', () => {
  const run = page();
  run("project = 'demo'");
  assert.equal(run('markedProject()'), 'demo');
  run("setTab('habits')");
  assert.equal(run('markedProject()'), null);
});

test('leaving the habits returns to the project tab used last', () => {
  const run = page();
  assert.equal(run('activeTab()'), 'memory');
  run("setTab('history'); setTab('habits')");
  assert.deepEqual([run('activeTab()'), run('projectTab')], ['habits', 'history']);
});

// The page with every element faked by its id, and storage that remembers.
function faked({ stored = {}, broken = false } = {}) {
  const run = page();
  run(`var made = {}, saved = ${JSON.stringify(stored)};
    document.getElementById = (id) => (made[id] ??= { replaceChildren(...c) { this.shown = c; } });
    document.createElement = () => ({ append() {} });
    localStorage = {
      getItem: (k) => { if (${broken}) throw new Error('off'); return saved[k] ?? null; },
      setItem: (k, v) => { if (${broken}) throw new Error('off'); saved[k] = String(v); },
    };`);
  return run;
}

test('the habits button counts the habits waiting, and says so in words', () => {
  const run = faked();
  run('showWaiting(2)');
  assert.deepEqual([run('made.waiting.hidden'), run('made.waiting.textContent')], [false, '2']);
  assert.match(run('made.habitsButton.ariaLabel'), /habits, 2 waiting/);
  assert.equal(run('made.habitsButton.title'), run('made.habitsButton.ariaLabel'));
  run('showWaiting(0)');
  assert.equal(run('made.waiting.hidden'), true);
  assert.equal(run('made.habitsButton.ariaLabel'), "Claude's habits");
});

test('the tab name counts the habits waiting, unless notifications are off', () => {
  const run = faked();
  run('showWaiting(2)');
  assert.equal(run('document.title'), '(2) Loci');
  run("saveNotify('off'); retitle()");
  assert.equal(run('document.title'), 'Loci');
});

test('only a suggestion newer than the last one seen is new', () => {
  const run = faked();
  const ask = (...ids) => ids.map((id) => run(`isNewSuggestion(${id})`));
  assert.deepEqual(ask(4, 4, 7, 0, 7, 8), [false, false, true, false, false, true]);
  assert.equal(run("saved['loci-habit-seen']"), '8');
  assert.equal(run('isNewSuggestion(undefined)'), false);
});

test('the first suggestion is new, and a reload does not tell it again', () => {
  const quiet = faked();
  assert.deepEqual([quiet('isNewSuggestion(0)'), quiet('isNewSuggestion(1)')], [false, true]);
  assert.equal(faked({ stored: { 'loci-habit-seen': '5' } })('isNewSuggestion(5)'), false);
  assert.equal(faked({ stored: { 'loci-habit-seen': '5' } })('isNewSuggestion(6)'), true);
  const off = faked({ broken: true });
  assert.deepEqual([off('isNewSuggestion(1)'), off('isNewSuggestion(2)')], [false, true]);
});

function alerting(choice, { tab = 'memory', hidden = false } = {}) {
  const run = faked({ stored: { 'loci-habit-seen': '1', ...(choice && { 'loci-notify': choice }) } });
  run(`var sent = [];
    var Notification = function (title) { sent.push(title); };
    Notification.permission = 'granted';
    document.hidden = ${hidden};
    setTab('${tab}');
    alertSuggestion(2);`);
  return { toast: run("made.note?.shown?.[0] ?? ''"), sent: run('sent.length') };
}

test('a new suggestion is told on the page, or on the desktop when out of sight', () => {
  assert.match(alerting(null).toast, /new habit/);
  assert.equal(alerting(null, { hidden: true }).sent, 0);
  assert.equal(alerting('desktop', { hidden: true }).sent, 1);
  assert.equal(alerting('desktop').sent, 0);
  assert.deepEqual(alerting('off', { hidden: true }), { toast: '', sent: 0 });
  assert.equal(alerting(null, { tab: 'habits' }).toast, '');
});

test('desktop notifications are taken only when the browser allows them', async () => {
  const run = faked();
  assert.match(await run("chooseNotify('desktop')"), /no desktop notifications/);
  run("var Notification = { requestPermission: async () => 'denied' }");
  assert.match(await run("chooseNotify('desktop')"), /did not allow/);
  assert.equal(run('readNotify()'), 'page');
  run("Notification.requestPermission = async () => 'granted'");
  assert.equal(await run("chooseNotify('desktop')"), '');
  assert.equal(run('readNotify()'), 'desktop');
  assert.equal(await run("chooseNotify('off')"), '');
  assert.equal(run('readNotify()'), 'off');
  const broken = faked({ broken: true });
  await broken("chooseNotify('off')");
  assert.equal(broken('readNotify()'), 'off');
});

test('suggestions wait above the form for a new habit', () => {
  const habits = section('habits', '<section id="settings"');
  assert.match(habits, /id="suggestions"[^>]*hidden[\s\S]*id="suggestList"[\s\S]*<form id="newHabit"/);
  const rows = ['candidate', 'approved', 'rejected', 'pending'].map((status, id) => ({ id, status }));
  const sorted = page()(`JSON.stringify(Object.values(sortHabits(${JSON.stringify(rows)})).map((l) => l.map((p) => p.id)))`);
  assert.deepEqual(JSON.parse(sorted), [[0, 3], [1], [2]]);
});

test('every answer to restoring a memory is explained', () => {
  const run = page();
  const say = (result) => run(`restoreNote(7, ${JSON.stringify(result)})`);
  assert.match(say({ restored: true }), /Restored #7/);
  assert.match(say({ restored: true, waitingOn: 3 }), /#7.*#3/);
  assert.match(say({ restored: true, reopened: 9 }), /#7.*#9/);
  assert.match(say({ restored: false, problem: 'not-found' }), /#7.*not found/);
  assert.match(say({ restored: false, problem: 'waiting' }), /#7.*waiting on you/);
  assert.match(say({ restored: false, problem: 'in-use' }), /#7.*in use/);
});

test('every answer to settling a conflict is explained', () => {
  const run = page();
  const say = (choice, result) => run(`resolveNote(7, '${choice}', ${JSON.stringify(result)})`);
  const done = { resolved: true, otherId: 3 };
  assert.match(say('new', done), /#7.*instead of.*#3/);
  assert.match(say('old', done), /#3.*#7/);
  assert.match(say('both', done), /both.*#7.*#3/);
  assert.match(say('new', { resolved: false, problem: 'not-found' }), /#7.*not found/);
  assert.match(say('new', { resolved: false, problem: 'not-waiting' }), /#7.*no longer waiting/);
});

test('only an instruction in use is pinned above the list', () => {
  const run = page();
  const rows = [
    { id: 1, kind: 'instruction', state: 'active' },
    { id: 2, kind: 'instruction', state: 'waiting' },
    { id: 3, kind: 'instruction', state: 'replaced' },
    { id: 4, kind: 'decision', state: 'active' },
  ];
  assert.deepEqual(JSON.parse(run(`JSON.stringify(pinnedRows(${JSON.stringify(rows)}).map((r) => r.id))`)), [1]);
});

test('a long file name is cut in the middle on the graph, keeping its extension', () => {
  const run = page();
  const fit = (name) => run(`graphLabel(${JSON.stringify(name)})`);
  assert.equal(fit('db.js'), 'db.js');
  const cut = fit('woolly-sleeping-glade-of-5a33b251-0000-1111-2222-e18021bf74ed.md');
  assert.ok(Array.from(cut).length <= 24, cut);
  assert.match(cut, /^woolly-.*….*\.md$/);
  assert.ok(Array.from(fit('x'.repeat(60))).length <= 24);
  const thai = fit(`${'🧠'.repeat(40)}.md`);
  assert.ok(Array.from(thai).length <= 24 && thai.isWellFormed(), thai);
});

test('a graph label near a side edge grows inwards', () => {
  const run = page();
  const anchor = (x) => run(`labelAnchor(${x}, 1000)`);
  assert.equal(anchor(50), 'start');
  assert.equal(anchor(500), 'middle');
  assert.equal(anchor(950), 'end');
});

test('the graph is a view inside the memory tab, not a tab of its own', () => {
  const memory = html.slice(html.indexOf('<section id="memory"'), html.indexOf('<section id="history"'));
  assert.match(memory, /data-view="list"[\s\S]*data-view="graph"/);
  assert.match(memory, /id="graphBody"/);
  assert.equal(page()('typeof TABS.graph'), 'undefined');
});

const tree = (rows) => JSON.parse(page()(`JSON.stringify(projectTree(${JSON.stringify(rows)}))`));
const shape = (nodes) => nodes.map((n) => (n.children?.length ? [n.row.slug, n.label, shape(n.children)] : [n.row.slug, n.label]));
const folder = (slug, path = null, gitRemote = null) => ({ slug, path, gitRemote, observations: 1 });

test('repositories are listed by name, apart from folders', () => {
  const t = tree([
    folder('github.com-me-tool', '/Users/me/tool', 'https://github.com/me/tool.git'),
    folder('gitlab.com-me-api', '/Users/me/api', 'git@gitlab.com:me/api'),
    folder('github.com-me-old'),
    folder('Users-me-notes', '/Users/me/notes'),
  ]);
  assert.deepEqual(shape(t.repos), [['github.com-me-tool', 'tool'], ['gitlab.com-me-api', 'api'], ['github.com-me-old', 'me-old']]);
  assert.deepEqual(shape(t.folders), [['Users-me-notes', '~/notes']]);
});

test('folders nest under the folder that holds them, named from there', () => {
  const t = tree([
    folder('c', '/d/Besthai/token-tracker/src'),
    folder('a', '/d/Besthai'),
    folder('s', '/d/Besthai-token-tracker'),
    folder('b', '/d/Besthai/token-tracker'),
  ]);
  assert.deepEqual(shape(t.folders), [['a', '/d/Besthai', [['b', 'token-tracker', [['c', 'src']]]]], ['s', '/d/Besthai-token-tracker']]);
});

test('the home folder holds nothing, and a folder of unknown place stands alone', () => {
  const t = tree([folder('Users-me', '/Users/me'), folder('Users-me-work', '/Users/me/work'), folder('Users-me-work-x')]);
  assert.deepEqual(shape(t.folders), [['Users-me', 'Home folder'], ['Users-me-work', '~/work'], ['Users-me-work-x', 'work-x']]);
});

test('Windows paths nest too', () => {
  const t = tree([folder('p', 'C:\\d\\app'), folder('q', 'C:\\d\\app\\web')]);
  assert.deepEqual(shape(t.folders), [['p', 'C:/d/app', [['q', 'web']]]]);
});

test('scratch workspaces are folded into a group of their own', () => {
  const slug = 'Users-me-x-scratch-workspaces-y-scratch-2026-12-02-79b248';
  const t = tree([folder(slug, '/Users/me/x/scratch-workspaces/y/scratch-2026-12-02-79b248')]);
  assert.deepEqual(shape(t.scratch), [[slug, 'scratch 2026-12-02']]);
  assert.deepEqual(t.folders, []);
});

test('deleting a project says what went and that it can come back', () => {
  const run = page();
  const say = (result) => run(`removeNote('tool', ${JSON.stringify(result)})`);
  assert.match(say({ deleted: true, observations: 12 }), /tool.*12 memories.*session/);
  assert.match(say({ deleted: false }), /tool.*not found/);
});

test('asking again before deleting a project names it', () => {
  const ask = (count) => page()(`armedDelete('github.com-me-tool', ${count})`);
  assert.match(ask(12), /me-tool.*12 memories/);
  assert.match(ask(1), /1 memory$/);
});

test('the page speaks English, dates included', () => {
  assert.match(html, /<html lang="en">/);
  for (const name of [...scripts, 'index.html']) assert.doesNotMatch(read(name), /[\u0E00-\u0E7F]|th-TH/, name);
  const run = page();
  assert.match(run("when('2026-12-04T12:00:00Z')"), /Dec 4, 2026/);
  assert.equal(run("dayLabel('2026-12-04')"), 'Dec 4');
  // Times alone read like the times inside a full date, with no leading zero.
  assert.match(run('timeOf(new Date(2026, 11, 4, 9, 5))'), /^9:05\sAM$/);
});

test('the address says which project to open, and the folder it was asked from', () => {
  const run = page();
  const read = (hash) => JSON.parse(run(`JSON.stringify(readAddress(${JSON.stringify(hash)}))`));
  assert.deepEqual(read('#t=abc&p=demo'), { ticket: 'abc', slug: 'demo', dir: null, session: null, view: null });
  assert.deepEqual(read('#p=demo&d=%2Fd%2Fmy+notes%26more'), { ticket: null, slug: 'demo', dir: '/d/my notes&more', session: null, view: null });
  assert.deepEqual(read(''), { ticket: null, slug: null, dir: null, session: null, view: null });
  const written = run("projectHash('a b&c', '/d/x y')");
  assert.deepEqual(read(written), { ticket: null, slug: 'a b&c', dir: '/d/x y', session: null, view: null });
  assert.equal(run('projectHash(null)'), '');
  assert.deepEqual(read(run("projectHash('demo', null, 'abc-1')")), { ticket: null, slug: 'demo', dir: null, session: 'abc-1', view: null });
  assert.deepEqual(read(run("projectHash(null, null, 'abc-1')")), { ticket: null, slug: null, dir: null, session: 'abc-1', view: null });
  assert.equal(read(run("projectHash('demo', null, null, 'habits')")).view, 'habits');
});

test('a folder with no project of its own opens the project that holds it', () => {
  const rows = [
    folder('Users-me', '/Users/me'),
    folder('a', '/d/app'),
    folder('b', '/d/app/web'),
    folder('github.com-me-tool', '/d/tool', 'git@github.com:me/tool'),
  ];
  const pick = (slug, dir = null) => page()(`pickProject(${JSON.stringify(rows)}, ${JSON.stringify(slug)}, ${JSON.stringify(dir)})`);
  assert.equal(pick('a'), 'a');
  assert.equal(pick('new', '/d/app/web/src'), 'b');
  assert.equal(pick('new', '/d/app/docs'), 'a');
  assert.equal(pick('new', 'C:\\elsewhere'), null);
  assert.equal(pick('new', '/Users/me/other'), null);
  assert.equal(pick('new', '/d/tool/sub'), null);
  assert.equal(pick('new', '/d/application'), null);
  assert.equal(pick('new'), null);
});

// Reads the project list as the page does, with the screen left out.
async function opening(hash, rows) {
  const run = page();
  run(`var seen = { refreshed: 0, note: '', address: '' };
    var location = { pathname: '/', hash: ${JSON.stringify(hash)} };
    var history = { replaceState: (a, b, url) => { seen.address = url; location.hash = url.slice(1); } };
    api = async () => (${JSON.stringify(rows)});
    drawProjects = showHeader = () => {};
    refresh = () => { seen.refreshed += 1; };
    document.getElementById = () => ({ set textContent(text) { seen.note = text; } });`);
  await run('signIn().then(loadProjects)');
  return JSON.parse(run('JSON.stringify({ ...seen, project })'));
}

const listed = [folder('first', '/d/first'), folder('second', '/d/second')];

test('the page opens on the project in the address, and reads it', async () => {
  assert.deepEqual(await opening('#p=second', listed), { refreshed: 1, note: '', address: '/#p=second', project: 'second' });
});

test('a folder with nothing remembered opens the newest project and says so', async () => {
  const seen = await opening('#p=Users-me-Desktop-fresh', listed);
  assert.equal(seen.project, 'first');
  assert.equal(seen.address, '/#p=first');
  assert.equal(seen.refreshed, 1);
  assert.match(seen.note, /No memories.*fresh/);
});

test('with no project in the address the newest one opens, without a note', async () => {
  assert.deepEqual(await opening('', listed), { refreshed: 1, note: '', address: '/#p=first', project: 'first' });
});

test('a reload on the habits stays on them', async () => {
  const run = page();
  run(`var location = { pathname: '/', hash: '#p=demo&v=habits' };
    var history = { replaceState: (a, b, url) => { location.hash = url.slice(1); } };`);
  await run('signIn()');
  assert.equal(run('activeTab()'), 'habits');
  run("showAddress('other')");
  assert.equal(run('location.hash'), '#p=other&v=habits');
});

test('the tab is named after the session, then the project', () => {
  const run = page();
  const name = (title, slug) => run(`tabTitle(${JSON.stringify(title)}, ${JSON.stringify(slug)})`);
  assert.equal(name('Realtime UI', 'Users-me-Desktop-app'), 'Realtime UI · Loci');
  assert.equal(name(null, 'Users-me-Desktop-app'), 'app · Loci');
  assert.equal(name(null, null), 'Loci');
});

test('the tab keeps the session through the sign-in', async () => {
  const run = page();
  run(`var location = { pathname: '/', hash: '#t=x&p=demo&s=abc-1' };
    var history = { replaceState: (a, b, url) => { location.hash = url.slice(1); } };
    var fetch = async () => ({ ok: false });`);
  await run('signIn()');
  run("showAddress('other')");
  assert.equal(run('location.hash'), '#p=other&s=abc-1');
});

test('the page has the logo as its icon and beside its name', () => {
  assert.match(html, /<link rel="icon" href="\/ui\/logo.svg"/);
  assert.match(html, /<h1><img src="\/ui\/logo.svg" alt=""[^>]*>Loci<\/h1>/);
  assert.doesNotMatch(read('logo.svg'), /style=|<script/);
});

// One round of live updating, with the worker and the screen faked.
function beating() {
  const run = page();
  run(`var world = { stamp: 'a', title: 'S', hidden: false, busy: false, down: false };
    var seen = { loads: 0, projects: 0, titles: [] };
    document.getElementById = () => ({ hidden: false });
    Object.defineProperty(document, 'hidden', { get: () => world.hidden });
    document.querySelectorAll = () => (world.busy ? [{ getClientRects: () => [1] }] : []);
    api = async () => { if (world.down) throw new Error('down'); return { stamp: world.stamp, title: world.title }; };
    retitle = () => seen.titles.push(sessionTitle);
    loadStatus = async () => {};
    loadProjects = async () => { seen.projects += 1; };
    activeTab = () => 'history';
    TABS.history.load = async () => { seen.loads += 1; };
    project = 'demo';`);
  const step = async (change = {}) => {
    run(`Object.assign(world, ${JSON.stringify(change)})`);
    await run('beat()').catch((e) => { if (e.message !== 'down') throw e; });
    return JSON.parse(run('JSON.stringify(seen)'));
  };
  return Object.assign(step, { run });
}

test('the open tab is read again only when the stamp moves', async () => {
  const beat = beating();
  assert.equal((await beat()).loads, 1);
  assert.equal((await beat()).loads, 1);
  assert.equal((await beat({ stamp: 'b' })).loads, 2);
});

test('an edit or an armed button holds the redraw until it is over', async () => {
  const beat = beating();
  await beat();
  const held = await beat({ stamp: 'b', busy: true });
  assert.deepEqual([held.loads, held.projects], [1, 1]);
  assert.equal((await beat({ busy: false })).loads, 2);
});

test('a hidden tab only keeps its name up to date', async () => {
  const beat = beating();
  await beat();
  const away = await beat({ stamp: 'b', title: 'Renamed', hidden: true });
  assert.deepEqual([away.loads, away.projects, away.titles.at(-1)], [1, 1, 'Renamed']);
  assert.equal((await beat({ hidden: false })).loads, 2);
});

test('a change missed while the worker was away is picked up after', async () => {
  const beat = beating();
  await beat();
  assert.equal((await beat({ stamp: 'b', down: true })).loads, 1);
  assert.equal((await beat({ down: false })).loads, 2);
});

test('a hidden tab still hears of a new suggestion', async () => {
  const beat = beating();
  const run = beat.run;
  run("var heard = []; alertSuggestion = (id) => heard.push(id); world.newestHabit = 3;");
  run('api = async () => ({ stamp: world.stamp, title: world.title, newestHabit: world.newestHabit });');
  await beat({ hidden: true });
  assert.equal(run('heard.join()'), '3');
});

// The theme code against a faked root element, storage and buttons.
function theming(stored, { broken = false } = {}) {
  const run = page();
  run(`var saved = ${JSON.stringify(stored)};
    var buttons = ['system', 'light', 'dark'].map((c) => ({ dataset: { themeChoice: c }, setAttribute(k, v) { this[k] = v; } }));
    document.documentElement = { dataset: {} };
    document.querySelectorAll = () => buttons;
    localStorage = {
      getItem: () => { if (${broken}) throw new Error('off'); return saved; },
      setItem: (k, v) => { if (${broken}) throw new Error('off'); saved = v; },
    };`);
  return run;
}

test('the theme follows the system until one is chosen', () => {
  assert.equal(theming(null)('readTheme()'), 'system');
  assert.equal(theming('dark')('readTheme()'), 'dark');
  assert.equal(theming('purple')('readTheme()'), 'system');
  assert.equal(theming('dark', { broken: true })('readTheme()'), 'system');
});

test('a chosen theme is put on the page, and the system one taken off', () => {
  const run = theming(null);
  run("applyTheme('dark')");
  assert.equal(run('document.documentElement.dataset.theme'), 'dark');
  run("applyTheme('system')");
  assert.equal(run("'theme' in document.documentElement.dataset"), false);
});

test('choosing a theme saves it and marks its button', () => {
  const run = theming(null);
  run("chooseTheme('light')");
  assert.deepEqual([run('saved'), run('document.documentElement.dataset.theme')], ['light', 'light']);
  assert.equal(run("buttons.map((b) => b['aria-pressed']).join()"), 'false,true,false');
});

test('a theme still applies with storage turned off', () => {
  const run = theming(null, { broken: true });
  run("chooseTheme('dark')");
  assert.equal(run('document.documentElement.dataset.theme'), 'dark');
});

test('the theme is set before the page is drawn, from buttons that are not tabs', () => {
  const head = html.slice(0, html.indexOf('</head>'));
  assert.match(head, /<script src="\/ui\/theme\.js"><\/script>/);
  const choices = [...html.matchAll(/<button[^>]*data-theme-choice="([a-z]+)"[^>]*>/g)];
  assert.deepEqual(choices.map((m) => m[1]), ['system', 'light', 'dark']);
  for (const [tag] of choices) assert.doesNotMatch(tag, /data-tab|data-view/);
});

const section = (id, next) => html.slice(html.indexOf(`<section id="${id}"`), html.indexOf(next));

test('settings is a page of no project, like the habits', async () => {
  const run = page();
  run("project = 'demo'; setTab('history'); setTab('settings')");
  assert.deepEqual([run('markedProject()'), run('projectTab')], [null, 'history']);
  run(`var location = { pathname: '/', hash: '#p=demo&v=settings' };
    var history = { replaceState: (a, b, url) => { location.hash = url.slice(1); } };
    setTab('memory');`);
  await run('signIn()');
  assert.equal(run('activeTab()'), 'settings');
  run("showAddress('other')");
  assert.equal(run('location.hash'), '#p=other&v=settings');
});

test('an address cannot put a project tab or an unknown one forward as a page', async () => {
  for (const view of ['history', 'constructor', 'nothing']) {
    const run = page();
    run(`var location = { pathname: '/', hash: '#v=${view}' };`);
    await run('signIn()');
    assert.equal(run('activeTab()'), 'memory', view);
  }
});

test('the settings are fixed markup: theme, learning and the background model', () => {
  const menu = html.slice(html.indexOf('<aside'), html.indexOf('</aside>'));
  assert.doesNotMatch(menu, /data-theme-choice/);
  const settings = section('settings', '<p id="note"');
  const choices = (attr) => [...settings.matchAll(new RegExp(`data-${attr}="([a-z]+)"`, 'g'))].map((m) => m[1]);
  assert.deepEqual(choices('theme-choice'), ['system', 'light', 'dark']);
  assert.deepEqual(choices('learning'), ['on', 'off']);
  assert.deepEqual(choices('model'), ['haiku', 'sonnet']);
  assert.deepEqual(choices('notify'), ['off', 'page', 'desktop']);
  assert.match(settings, /deletes/);
});

test('the form for a new habit is outside the list that is redrawn', () => {
  const habits = section('habits', '<section id="settings"');
  assert.match(habits, /<form id="newHabit"[\s\S]*<input id="habitText"[^>]*maxlength="500"[\s\S]*<\/form>\s*<div id="habitList"><\/div>/);
});

// The settings page against a faked worker and screen.
async function settingsPage(settings, learning = false) {
  const run = page();
  run(`var made = {};
    var node = (data) => ({ dataset: data, setAttribute(k, v) { this[k] = v; } });
    var groups = { learning: ['on', 'off'].map((v) => node({ learning: v })), model: ['haiku', 'sonnet'].map((v) => node({ model: v })) };
    document.getElementById = (id) => (made[id] ??= {});
    document.querySelectorAll = (selector) => groups[selector.slice(6, -1)] || [];
    api = async (path) => (path === '/prefs' ? { learning: ${learning}, preferences: [] } : ${JSON.stringify(settings)});`);
  await run('TABS.settings.load()');
  return {
    pressed: (group) => run(`groups.${group}.map((b) => b['aria-pressed']).join()`),
    disabled: () => run('groups.model.map((b) => Boolean(b.disabled)).join()'),
    text: (id) => run(`made.${id}.textContent`),
  };
}

test('the settings page shows what is in force', async () => {
  const seen = await settingsPage({ model: 'sonnet', fixedBy: null }, true);
  assert.deepEqual([seen.pressed('learning'), seen.pressed('model'), seen.disabled()], ['true,false', 'false,true', 'false,false']);
  assert.match(seen.text('learningText'), /deletes/);
});

test('a model fixed by LOCI_MODEL cannot be changed on the page, and says so', async () => {
  const seen = await settingsPage({ model: 'haiku', fixedBy: 'opus' });
  assert.deepEqual([seen.pressed('model'), seen.disabled()], ['false,false', 'true,true']);
  assert.match(seen.text('modelText'), /LOCI_MODEL.*opus/);
});

test('habits past the limit are marked as not given to Claude', () => {
  const run = page();
  const rows = [1, 2, 3].map((id) => ({ id, status: 'approved' })).concat({ id: 4, status: 'rejected' });
  assert.equal(run(`[...overLimit(${JSON.stringify(rows)}, 2)].join()`), '3');
  assert.equal(run(`[...overLimit(${JSON.stringify(rows)}, 10)].join()`), '');
});

test('adding a habit over the limit does not say it will apply', () => {
  const run = page();
  assert.match(run('addedNote(7, false)'), /p7.*next session/);
  assert.match(run('addedNote(12, true)'), /p12.*not given to Claude/);
  assert.doesNotMatch(run('addedNote(12, true)'), /next session/);
});
