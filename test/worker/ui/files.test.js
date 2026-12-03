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
  assert.deepEqual(tabs, ['overview', 'memory', 'timeline', 'graph', 'sessions', 'habits']);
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
  assert.match(say({ restored: true }), /กู้คืน #7/);
  assert.match(say({ restored: true, waitingOn: 3 }), /#7.*#3/);
  assert.match(say({ restored: true, reopened: 9 }), /#7.*#9/);
  assert.match(say({ restored: false, problem: 'not-found' }), /ไม่พบ.*#7/);
  assert.match(say({ restored: false, problem: 'waiting' }), /#7.*รอคุณตัดสิน/);
  assert.match(say({ restored: false, problem: 'in-use' }), /#7.*ใช้อยู่/);
});

test('every answer to settling a conflict is explained', () => {
  const run = page();
  const say = (choice, result) => run(`resolveNote(7, '${choice}', ${JSON.stringify(result)})`);
  const done = { resolved: true, otherId: 3 };
  assert.match(say('new', done), /#7.*แทน.*#3/);
  assert.match(say('old', done), /#3.*#7/);
  assert.match(say('both', done), /ทั้ง.*#7.*#3/);
  assert.match(say('new', { resolved: false, problem: 'not-found' }), /ไม่พบ.*#7/);
  assert.match(say('new', { resolved: false, problem: 'not-waiting' }), /#7.*ไม่ได้รอ/);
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
