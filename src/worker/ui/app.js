// Loci viewer, shared parts: sign-in, projects, tabs and settling memories.
// Remembered text only ever goes in as text nodes: observations come from tool
// output and may contain markup. Each tab has its own file and registers in TABS.
const TOKEN_KEY = 'loci-token';
const SIGN_IN_HELP = 'หน้านี้ยังไม่ได้รับสิทธิ์ พิมพ์ loci ui ใน Claude Code เพื่อเปิดใหม่';
let token = readStored();
const KINDS = { decision: 'การตัดสินใจ', capture: 'บันทึก', instruction: 'คำสั่งประจำ' };
const STATES = { active: 'ใช้อยู่', waiting: 'รอตัดสิน', replaced: 'ถูกแทนแล้ว', duplicate: 'ซ้ำ', rejected: 'ไม่ใช้' };
const TABS = {};
const $ = (id) => document.getElementById(id);

let project = null;
let totals = new Map();
let loads = 0;

// A slower reply for an earlier tab, project or query must not overwrite a newer one.
function latest() {
  const mine = ++loads;
  return () => mine !== loads;
}

function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  for (const c of children) node.append(c);
  return node;
}

const note = (text) => { $('note').textContent = text; };
const fail = (e) => note(`ทำไม่สำเร็จ: ${e.message}`);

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

// `loci ui` opens the page with a one-time ticket after the #, which buys the token.
async function signIn() {
  const ticket = new URLSearchParams(location.hash.slice(1)).get('t');
  if (!ticket) return;
  history.replaceState(null, '', location.pathname);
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
  if (!res.ok) throw new Error(`${path} ตอบ ${res.status}`);
  return res.json();
}

const when = (ts) => (ts ? new Date(ts).toLocaleString('th-TH', { dateStyle: 'medium', timeStyle: 'short' }) : '—');
const shortDay = (ts) => (ts ? new Date(ts).toLocaleDateString('th-TH', { day: 'numeric', month: 'short' }) : '');
const shortPath = (file) => file.split('/').slice(-2).join('/');
const timeOf = (ts) => (ts ? new Date(ts).toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit' }) : '');

function dayOf(ts) {
  if (!ts) return 'ไม่ทราบวันที่';
  const day = new Date(ts).toDateString();
  if (day === new Date().toDateString()) return 'วันนี้';
  if (day === new Date(Date.now() - 864e5).toDateString()) return 'เมื่อวาน';
  return new Date(ts).toLocaleDateString('th-TH', { dateStyle: 'long' });
}

// Slugs are paths or remotes with the separators flattened to "-", so this only
// trims what is certainly noise. The full slug stays available as a tooltip.
function projectName(slug) {
  const scratch = slug.match(/scratch-workspaces-.*scratch-(\d{4}-\d{2}-\d{2})/);
  if (scratch) return { name: `scratch ${scratch[1]}`, source: 'พื้นที่ชั่วคราว' };
  if (slug.startsWith('github.com-')) return { name: slug.slice('github.com-'.length), source: 'GitHub' };
  if (/^Users-[^-]+$/.test(slug)) return { name: 'โฟลเดอร์หลักของเครื่อง', source: 'ในเครื่อง' };
  return { name: slug.replace(/^Users-[^-]+-(Desktop-)?/, ''), source: 'ในเครื่อง' };
}

const button = (label, onclick, className = 'act') => el('button', { type: 'button', className, textContent: label, onclick });

// A button that asks again in place instead of opening a browser dialog.
function confirmButton(label, onConfirm) {
  const b = button(label, () => {
    if (b.dataset.armed) return onConfirm().catch(fail);
    b.dataset.armed = '1';
    b.textContent = 'กดอีกครั้งเพื่อลบ';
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
  const cell = el('span', { className: `kind ${o.kind || ''}`, textContent: KINDS[o.kind] || o.kind || 'อื่นๆ' });
  if (o.state && o.state !== 'active') cell.append(el('span', { className: `state ${o.state}`, textContent: STATES[o.state] || o.state }));
  return cell;
}

function memoryMeta(o) {
  const meta = el('div', { className: 'meta' }, el('span', { textContent: when(o.ts) }));
  if (o.status === 'open' && o.kind !== 'instruction' && !isSetAside(o.state)) meta.append(el('span', { className: 'open', textContent: 'ยังค้าง' }));
  if (o.file) meta.append(el('span', { className: 'file', textContent: shortPath(o.file), title: o.file }));
  if (o.score !== undefined) meta.append(el('span', { textContent: `คะแนน ${o.score}` }));
  meta.append(el('span', { textContent: `#${o.id}` }));
  return meta;
}

function restoreNote(id, result) {
  if (result.restored) {
    if (result.waitingOn) return `#${id} กลับมารอคุณตัดสินเทียบกับ #${result.waitingOn}`;
    if (result.reopened) return `กู้คืน #${id} แล้ว ส่วน #${result.reopened} กลับมารอคุณตัดสิน`;
    return `กู้คืน #${id} แล้ว`;
  }
  return {
    'not-found': `ไม่พบความจำ #${id} แล้ว`,
    waiting: `#${id} กำลังรอคุณตัดสิน`,
    'in-use': `#${id} ใช้อยู่แล้ว`,
  }[result.problem] || `กู้คืน #${id} ไม่สำเร็จ`;
}

function resolveNote(id, choice, result) {
  if (result.resolved) {
    return {
      new: `ใช้ #${id} แทน #${result.otherId} แล้ว`,
      old: `ใช้ #${result.otherId} ต่อ และพัก #${id} ไว้`,
      both: `ใช้ทั้ง #${id} และ #${result.otherId}`,
    }[choice];
  }
  return {
    'not-found': `ไม่พบความจำ #${id} แล้ว`,
    'not-waiting': `#${id} ไม่ได้รอการตัดสินแล้ว`,
  }[result.problem] || `ตัดสิน #${id} ไม่สำเร็จ`;
}

// Whatever the answer, the page is read again: it may have been out of date.
async function settle(path, body, explain) {
  try {
    note(explain(await api(path, { projectSlug: project, ...body })));
    await loadProjects();
    refresh();
  } catch (e) { fail(e); }
}

const restoreButton = (id) => button('กู้คืน', () => settle('/restore', { id }, (r) => restoreNote(id, r)));

function resolveButtons(id) {
  const choose = (label, choice, className) => button(label, () => settle('/resolve', { id, choice }, (r) => resolveNote(id, choice, r)), className);
  return el('div', { className: 'row' }, choose('ใช้อันใหม่', 'new', 'act primary'), choose('ใช้อันเดิม', 'old'), choose('ใช้ทั้งคู่', 'both'));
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

async function loadStatus() {
  const line = (text) => el('p', { textContent: text });
  try {
    const [s, h] = await Promise.all([api('/stats'), api('/health')]);
    const lines = [line(`ระบบทำงานอยู่ (${h.version})`)];
    if (s.pending) lines.push(line(`รอประมวลผล ${s.pending} รายการ`));
    if (s.missingKeywords) lines.push(el('p', {}, `${s.missingKeywords} รายการยังค้นได้ไม่ครบ แก้ด้วยคำสั่ง `, el('code', { textContent: 'loci reindex' })));
    $('status').replaceChildren(...lines);
  } catch { $('status').replaceChildren(line('ระบบไม่ตอบ ลองเปิดใหม่ด้วย loci ui')); }
}

const activeTab = () => document.querySelector('nav .on').dataset.tab;

function showHeader() {
  const tab = activeTab();
  const shown = project && tab !== 'habits' ? projectName(project) : null;
  $('source').textContent = tab === 'habits' ? 'ทุกโปรเจกต์' : shown?.source || '';
  $('title').textContent = tab === 'habits' ? 'นิสัยของ Claude' : shown?.name || 'เลือกโปรเจกต์';
  $('title').title = shown ? project : '';
  $('hint').textContent = TABS[tab].hint;
}

async function loadProjects() {
  const rows = await api('/api/projects');
  totals = new Map(rows.map((p) => [p.slug, p.observations]));
  const first = !project && rows.length;
  if (first) project = rows[0].slug;
  $('projects').replaceChildren(...rows.map((p) => {
    const { name } = projectName(p.slug);
    const latest = p.lastMemoryAt ? `ล่าสุด ${dayOf(p.lastMemoryAt)}` : 'ยังว่าง';
    const b = el('button', { type: 'button', className: p.slug === project ? 'on' : '', title: `${p.slug}\n${latest}` },
      el('span', { textContent: name }),
      el('small', { textContent: String(p.observations), ariaLabel: `${p.observations} ความจำ` }));
    b.onclick = () => {
      project = p.slug;
      note('');
      for (const other of $('projects').querySelectorAll('button')) other.classList.toggle('on', other === b);
      refresh();
    };
    return el('li', {}, b);
  }));
  if (first) refresh();
  if (!rows.length) $('overviewBody').replaceChildren(empty('ยังไม่มีโปรเจกต์ Loci จะเริ่มจดเมื่อคุณทำงานกับ Claude'));
}

function refresh() {
  hideTip();
  showHeader();
  TABS[activeTab()].load().catch(fail);
}

// A fresh ticket pasted into this tab only changes the part after the #.
window.addEventListener('hashchange', () => {
  if (location.hash.startsWith('#t=')) signIn().then(() => location.reload()).catch(fail);
});

// The tab files have all run by the time the document is ready.
document.addEventListener('DOMContentLoaded', () => {
  for (const b of document.querySelectorAll('nav button')) {
    b.onclick = () => {
      document.querySelectorAll('nav button').forEach((x) => x.classList.toggle('on', x === b));
      for (const name of Object.keys(TABS)) $(name).hidden = name !== b.dataset.tab;
      note('');
      refresh();
    };
  }
  $('note').onclick = () => note('');

  showHeader();
  signIn()
    .catch(fail)
    .then(() => {
      loadStatus();
      return loadProjects();
    })
    .catch(fail);
});
