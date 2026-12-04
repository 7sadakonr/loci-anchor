import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { register } from '../../../src/worker/routes/ui.js';
import { testServer } from '../../helpers/test-server.js';

const UI = new URL('../../../src/worker/ui/', import.meta.url);
const read = (name) => fs.readFileSync(new URL(name, UI), 'utf8');
const html = read('index.html');
const linked = [...html.matchAll(/(?:src|href)="\/ui\/([^"]+)"/g)].map((m) => m[1]);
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

test('everything the page links to is served, and nothing in the folder is left out', async () => {
  const { server, baseUrl } = testServer(register);
  for (const name of linked) {
    const res = await fetch(`${baseUrl}/ui/${name}`);
    assert.equal(res.status, 200, name);
    assert.match(res.headers.get('content-type'), name.endsWith('.js') ? /javascript/ : /css/, name);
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
  assert.deepEqual(tabs, ['memory', 'history', 'habits']);
  assert.match(html, /<button data-tab="memory" class="on"/);
  const run = page();
  for (const name of tabs) {
    assert.match(html, new RegExp(`<section id="${name}"`), name);
    assert.equal(run(`typeof TABS.${name}.load`), 'function', name);
    assert.equal(run(`typeof TABS.${name}.hint`), 'string', name);
  }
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
