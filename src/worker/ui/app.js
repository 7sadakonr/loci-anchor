// Loci viewer, shared parts: sign-in, tabs and settling memories.
// Remembered text only ever goes in as text nodes: observations come from tool
// output and may contain markup. Each tab has its own file and registers in TABS.
const TOKEN_KEY = 'loci-token';
const SIGN_IN_HELP = 'This page is not signed in. Type loci ui in Claude Code to open it again';
let token = readStored();
const KINDS = { decision: 'Decision', capture: 'Note', instruction: 'Standing instruction' };
const STATES = { active: 'In use', waiting: 'Waiting on you', replaced: 'Replaced', duplicate: 'Duplicate', rejected: 'Not used' };
const TABS = {};
const $ = (id) => document.getElementById(id);

let project = null;
let totals = new Map();
let listed = false;
const loads = {};

// A slower reply for an earlier tab, project or query must not overwrite a newer one.
function latest(key = 'tab') {
  const mine = loads[key] = (loads[key] || 0) + 1;
  return () => mine !== loads[key];
}

function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  for (const c of children) node.append(c);
  return node;
}

const note = (text) => { $('note').textContent = text; };
const fail = (e) => note(`Could not do that: ${e.message}`);

// `backticked` runs become <code>, and everything stays a text node.
function inline(tag, text) {
  const parts = text.replace(/\*\*/g, '').split(/`([^`\n]+)`/);
  return el(tag, { className: 'text' }, ...parts.map((part, i) => (i % 2 ? el('code', { textContent: part }) : part)));
}

// Storage can be turned off in the browser; the token then lasts for this tab only.
function readStored() {
  try { return localStorage.getItem(TOKEN_KEY) || ''; } catch { return ''; }
}

function keep(value) {
  token = value;
  try {
    if (value) localStorage.setItem(TOKEN_KEY, value);
    else localStorage.removeItem(TOKEN_KEY);
  } catch { /* kept in memory only */ }
}

const post = (path, body, headers = {}) => fetch(path, {
  method: 'POST',
  headers: { ...headers, 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
});

// What follows the # in the address: the sign-in ticket, the project this tab
// shows, the folder `loci ui` was typed in when that is not a repository, and
// whether it was left on the habits.
function readAddress(hash) {
  const params = new URLSearchParams(hash.slice(1));
  return { ticket: params.get('t'), slug: params.get('p'), dir: params.get('d'), session: params.get('s'), view: params.get('v') };
}

function projectHash(slug, dir, id, view) {
  const params = new URLSearchParams();
  if (slug) params.set('p', slug);
  if (slug && dir) params.set('d', dir);
  if (id) params.set('s', id);
  if (view) params.set('v', view);
  return params.size ? `#${params}` : '';
}

// The Claude Code session `loci ui` was typed in, and what it is called now.
let session = null;
let sessionTitle = null;

// What is on screen: one of a project's tabs, or a page that belongs to no
// project. Only those pages bring a title of their own.
let tab = 'memory';
let projectTab = 'memory';
function activeTab() { return tab; }
const isPage = (name) => Boolean(TABS[name]?.title);

function setTab(name) {
  tab = name;
  if (!isPage(name)) projectTab = name;
}

// Each tab keeps its own place in its own address, so a reload stays on it.
const showAddress = (slug, dir) => history.replaceState(null, '', `${location.pathname}${projectHash(slug, dir, session, isPage(tab) ? tab : null)}`);

// The project the address asked for, until the list of projects has been read.
let wanted = null;

// `loci ui` opens the page with a one-time ticket after the #, which buys the token.
async function signIn() {
  const { ticket, slug, dir, session: from, view } = readAddress(location.hash);
  session = from;
  if (isPage(view)) setTab(view);
  wanted = slug ? { slug, dir } : null;
  if (!ticket) return;
  showAddress(slug, dir);
  const res = await post('/ui/session', { ticket });
  if (res.ok) keep((await res.json()).token);
}

async function api(path, body) {
  // Reads need the token as much as writes do.
  if (!token) throw new Error(SIGN_IN_HELP);
  const headers = { 'x-loci-token': token };
  const res = await (body ? post(path, body, headers) : fetch(path, { headers }));
  if (res.status === 403) {
    keep('');
    throw new Error(SIGN_IN_HELP);
  }
  if (!res.ok) throw new Error(`${path} answered ${res.status}`);
  return res.json();
}

const LOCALE = 'en-US';
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const memories = (n) => plural(n, 'memory', 'memories');
const when = (ts) => (ts ? new Date(ts).toLocaleString(LOCALE, { dateStyle: 'medium', timeStyle: 'short' }) : '—');
const shortDay = (ts) => (ts ? new Date(ts).toLocaleDateString(LOCALE, { day: 'numeric', month: 'short' }) : '');
const shortPath = (file) => file.split('/').slice(-2).join('/');
const timeOf = (ts) => (ts ? new Date(ts).toLocaleTimeString(LOCALE, { hour: 'numeric', minute: '2-digit' }) : '');

function dayOf(ts) {
  if (!ts) return 'Unknown date';
  const day = new Date(ts).toDateString();
  if (day === new Date().toDateString()) return 'Today';
  if (day === new Date(Date.now() - 864e5).toDateString()) return 'Yesterday';
  return new Date(ts).toLocaleDateString(LOCALE, { dateStyle: 'long' });
}

// Slugs are paths or remotes with the separators flattened to "-", so this only
// trims what is certainly noise. The full slug stays available as a tooltip.
function projectName(slug) {
  const scratch = slug.match(/scratch-workspaces-.*scratch-(\d{4}-\d{2}-\d{2})/);
  if (scratch) return { name: `scratch ${scratch[1]}`, source: 'Scratch space' };
  if (slug.startsWith('github.com-')) return { name: slug.slice('github.com-'.length), source: 'GitHub' };
  if (/^Users-[^-]+$/.test(slug)) return { name: 'Home folder', source: 'Local' };
  return { name: slug.replace(/^Users-[^-]+-(Desktop-)?/, ''), source: 'Local' };
}

const button = (label, onclick, className = 'act') => el('button', { type: 'button', className, textContent: label, onclick });

// A button that asks again in place instead of opening a browser dialog.
function confirmButton(label, onConfirm, armedText = 'Press again to delete') {
  const b = button(label, () => {
    if (b.dataset.armed) return onConfirm().catch(fail);
    b.dataset.armed = '1';
    b.textContent = armedText;
    setTimeout(() => { delete b.dataset.armed; b.textContent = label; }, 3000);
  }, 'act danger');
  return b;
}

const pin = () => el('span', { className: 'pin', ariaHidden: 'true' });
const group = (title, items, pinned = false) => el('section', { className: 'group' },
  el('h3', {}, ...(pinned ? [pin()] : []), title), el('ul', { className: 'items' }, ...items));
const empty = (text) => el('p', { className: 'empty', textContent: text });

const isSetAside = (state) => state !== 'active' && state !== 'waiting';

// The kind of a memory, and its state when it is not simply in use.
function kindCell(o) {
  const cell = el('span', { className: `kind ${o.kind || ''}`, textContent: KINDS[o.kind] || o.kind || 'Other' });
  if (o.state && o.state !== 'active') cell.append(el('span', { className: `state ${o.state}`, textContent: STATES[o.state] || o.state }));
  return cell;
}

function memoryMeta(o) {
  const meta = el('div', { className: 'meta' }, el('span', { textContent: when(o.ts) }));
  if (o.status === 'open' && o.kind !== 'instruction' && !isSetAside(o.state)) meta.append(el('span', { className: 'open', textContent: 'Open' }));
  if (o.file) meta.append(el('span', { className: 'file', textContent: shortPath(o.file), title: o.file }));
  if (o.score !== undefined) meta.append(el('span', { textContent: `Score ${o.score}` }));
  meta.append(el('span', { textContent: `#${o.id}` }));
  return meta;
}

function restoreNote(id, result) {
  if (result.restored) {
    if (result.waitingOn) return `#${id} is waiting on you again, against #${result.waitingOn}`;
    if (result.reopened) return `Restored #${id}. #${result.reopened} is waiting on you again`;
    return `Restored #${id}`;
  }
  return {
    'not-found': `Memory #${id} was not found`,
    waiting: `#${id} is waiting on you`,
    'in-use': `#${id} is already in use`,
  }[result.problem] || `Could not restore #${id}`;
}

function resolveNote(id, choice, result) {
  if (result.resolved) {
    return {
      new: `Now using #${id} instead of #${result.otherId}`,
      old: `Kept #${result.otherId} and set #${id} aside`,
      both: `Using both #${id} and #${result.otherId}`,
    }[choice];
  }
  return {
    'not-found': `Memory #${id} was not found`,
    'not-waiting': `#${id} is no longer waiting on you`,
  }[result.problem] || `Could not settle #${id}`;
}

// Whatever the answer, the page is read again: it may have been out of date.
async function settle(path, body, explain) {
  try {
    note(explain(await api(path, { projectSlug: project, ...body })));
    await loadProjects();
    refresh();
  } catch (e) { fail(e); }
}

const restoreButton = (id) => button('Restore', () => settle('/restore', { id }, (r) => restoreNote(id, r)));

function resolveButtons(id) {
  const choose = (label, choice, className) => button(label, () => settle('/resolve', { id, choice }, (r) => resolveNote(id, choice, r)), className);
  return el('div', { className: 'row' }, choose('Use the new one', 'new', 'act primary'), choose('Keep the old one', 'old'), choose('Use both', 'both'));
}

// One hover label for every chart mark, placed beside the pointer.
function hideTip() {
  const tip = $('tip');
  if (tip) tip.hidden = true;
}

function tipped(node, text) {
  node.addEventListener('pointermove', (event) => {
    const tip = $('tip');
    tip.textContent = text;
    tip.hidden = false;
    tip.style.left = `${Math.max(8, Math.min(event.clientX + 12, window.innerWidth - tip.offsetWidth - 8))}px`;
    tip.style.top = `${Math.max(8, event.clientY - tip.offsetHeight - 12)}px`;
  });
  node.addEventListener('pointerleave', hideTip);
  return node;
}

// Left alone when it already says the same, as it is asked again and again.
let statusText = null;
function showStatus(lines) {
  const text = lines.map((l) => l.textContent).join('\n');
  if (text === statusText) return;
  statusText = text;
  $('status').replaceChildren(...lines);
}

async function loadStatus() {
  const line = (text) => el('p', { textContent: text });
  try {
    const [s, h] = await Promise.all([api('/stats'), api('/health')]);
    const lines = [line(`Running (${h.version})`)];
    if (s.pending) lines.push(line(`${s.pending} waiting to be processed`));
    if (s.missingKeywords) lines.push(el('p', {}, `${memories(s.missingKeywords)} not fully searchable yet. Run `, el('code', { textContent: 'loci reindex' })));
    showStatus(lines);
  } catch { showStatus([line('The worker is not answering. Type loci ui to reopen')]); }
}

const tabTitle = (title, slug) => [title || (slug && projectName(slug).name), 'Loci'].filter(Boolean).join(' · ');
function retitle() { document.title = countedTitle(tabTitle(sessionTitle, project)); }

function showHeader() {
  const page = isPage(tab) ? TABS[tab] : null;
  const shown = project && !page ? projectName(project) : null;
  $('source').textContent = page ? page.source : shown?.source || '';
  $('title').textContent = page ? page.title : shown?.name || 'Choose a project';
  $('title').title = shown ? project : '';
  $('hint').textContent = TABS[tab].hint;
  $('tabs').hidden = !shown;
  for (const b of document.querySelectorAll('[data-tab]')) {
    b.classList.toggle('on', b.dataset.tab === tab);
    b.ariaCurrent = b.dataset.tab === tab ? 'page' : null;
  }
  markProjects();
  showActions(page ? null : project);
  retitle();
}

function openTab(name) {
  setTab(name);
  showAddress(project);
  note('');
  refresh();
}

function refresh() {
  hideTip();
  showHeader();
  // With no project there is nothing to show but the way to get one.
  const blank = listed && !project && !isPage(tab);
  $('blank').hidden = !blank;
  for (const name of Object.keys(TABS)) $(name).hidden = blank || name !== tab;
  if (!blank) TABS[tab].load().catch(fail);
}

// A fresh ticket pasted into this tab only changes the part after the #.
window.addEventListener('hashchange', () => {
  if (location.hash.startsWith('#t=')) signIn().then(() => location.reload()).catch(fail);
});

// The tab files have all run by the time the document is ready.
document.addEventListener('DOMContentLoaded', () => {
  for (const b of document.querySelectorAll('[data-tab]')) b.onclick = () => openTab(b.dataset.tab);
  $('note').onclick = () => note('');

  showHeader();
  signIn()
    .catch(fail)
    .then(() => {
      loadStatus();
      return loadProjects();
    })
    .catch(fail)
    .finally(() => startLive());
});
