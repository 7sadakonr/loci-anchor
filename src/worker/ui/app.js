// Loci viewer. Every piece of remembered text goes in through textContent, never
// innerHTML: observations come from tool output and may contain markup.
const TOKEN_KEY = 'loci-token';
const SIGN_IN_HELP = 'หน้านี้ยังไม่ได้รับสิทธิ์ พิมพ์ loci ui ใน Claude Code เพื่อเปิดใหม่';
let token = readStored();
const LIMIT = 200;
const KINDS = { decision: 'การตัดสินใจ', capture: 'บันทึก', instruction: 'คำสั่งประจำ' };
const SECTIONS = { Requested: 'ขอให้ทำ', Completed: 'ทำแล้ว', Next: 'ต่อไป' };
const SECTION_ORDER = ['Next', 'Completed', 'Requested'];
const HINTS = {
  memory: 'กดที่แถวเพื่ออ่านเต็ม แก้ หรือลบ',
  sessions: 'สรุปของแต่ละรอบที่คุยกับ Claude ใหม่สุดอยู่บน',
  habits: 'วิธีที่ Claude ควรทำตัวกับคุณ ใช้ร่วมกันทุกโปรเจกต์ เฉพาะข้อที่คุณกดใช้ โดยเริ่มในรอบถัดไป',
};
const $ = (id) => document.getElementById(id);

let project = null;
let totals = new Map();
let kind = '';
let timer = null;
let loads = 0;
const openIds = new Set();

function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  for (const c of children) node.append(c);
  return node;
}

const note = (text) => { $('note').textContent = text; };
const fail = (e) => note(`ทำไม่สำเร็จ: ${e.message}`);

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

function editForm(o) {
  const area = el('textarea', { value: o.text, ariaLabel: `ข้อความของความจำ #${o.id}` });
  const save = button('บันทึกการแก้ไข', async () => {
    try {
      const r = await api('/observations/edit', { id: o.id, projectSlug: project, text: area.value });
      note(r.updated ? `แก้ #${o.id} แล้ว ข้อความเดิม: ${r.previous}` : 'แก้ไม่สำเร็จ');
      await loadMemory();
    } catch (e) { fail(e); }
  }, 'act primary');
  const cancel = button('ยกเลิก', () => loadMemory().catch(fail));
  return el('div', { className: 'editing' }, area, el('div', { className: 'row' }, save, cancel));
}

function memoryItem(o, withDate) {
  const li = el('li');
  const head = el('summary', {},
    el('span', { className: `kind ${o.kind || ''}`, textContent: KINDS[o.kind] || o.kind || 'อื่นๆ' }),
    el('span', { className: 'text', textContent: o.text }),
    el('span', { className: 'time', textContent: withDate ? shortDay(o.ts) : timeOf(o.ts) }));

  const meta = el('div', { className: 'meta' }, el('span', { textContent: when(o.ts) }));
  if (o.status === 'open' && o.kind !== 'instruction') meta.append(el('span', { className: 'open', textContent: 'ยังค้าง' }));
  if (o.file) meta.append(el('span', { className: 'file', textContent: shortPath(o.file), title: o.file }));
  meta.append(el('span', { textContent: `#${o.id}` }));

  const edit = button('แก้ไข', () => {
    const form = editForm(o);
    li.replaceChildren(form);
    form.querySelector('textarea').focus();
  });
  const remove = confirmButton('ลบ', async () => {
    await api('/forget', { id: o.id, projectSlug: project });
    openIds.delete(o.id);
    note(`ลบ #${o.id} แล้ว`);
    await loadProjects();
    await loadMemory();
  });

  const details = el('details', { open: openIds.has(o.id) }, head,
    el('div', { className: 'detail' }, meta, el('div', { className: 'row' }, edit, remove)));
  details.ontoggle = () => { if (details.open) openIds.add(o.id); else openIds.delete(o.id); };
  li.append(details);
  return li;
}

const pin = () => el('span', { className: 'pin', ariaHidden: 'true' });
const group = (title, items, pinned = false) => el('section', { className: 'group' },
  el('h3', {}, ...(pinned ? [pin()] : []), title), el('ul', { className: 'items' }, ...items));
const empty = (text) => el('p', { className: 'empty', textContent: text });

function renderKinds(rows) {
  const known = new Set([...Object.keys(KINDS), ...rows.map((r) => r.kind).filter(Boolean)]);
  $('kinds').replaceChildren(...['', ...known].map((k) => {
    const b = button(k ? KINDS[k] || k : 'ทั้งหมด', () => { kind = k; loadMemory().catch(fail); }, 'chip');
    b.setAttribute('aria-pressed', String(k === kind));
    return b;
  }));
}

function countText(shown, q) {
  if (q) return `พบ ${shown} รายการ เรียงตามความใกล้เคียง`;
  if (kind) return shown === LIMIT ? `แสดง ${LIMIT} รายการล่าสุด ใช้ช่องค้นหาเพื่อหาที่เก่ากว่า` : `${shown} รายการ`;
  const total = totals.get(project) ?? shown;
  return total > shown ? `แสดง ${shown} ล่าสุดจากทั้งหมด ${total} ใช้ช่องค้นหาเพื่อหาที่เก่ากว่า` : `ทั้งหมด ${shown} รายการ`;
}

// What the latest summarized session left to do, shown above the list.
function renderResume(sessions) {
  const last = sessions.find((s) => s.summary && parseSummary(s.summary).parts.Next);
  $('resume').hidden = !last;
  if (!last) return $('resume').replaceChildren();
  $('resume').replaceChildren(
    el('div', { className: 'resume-head' },
      el('h3', {}, pin(), 'ค้างจากรอบล่าสุด'),
      el('span', { textContent: when(last.started_at) })),
    inline('p', parseSummary(last.summary).parts.Next),
    button('ดูสรุปงานทั้งหมด', () => document.querySelector('nav [data-tab="sessions"]').click(), 'link'));
}

async function loadMemory() {
  if (!project) return;
  const mine = ++loads;
  const params = new URLSearchParams({ projectSlug: project, limit: String(LIMIT) });
  const q = $('q').value.trim();
  if (q) params.set('q', q);
  if (kind) params.set('kind', kind);
  const [rows, sessions] = await Promise.all([
    api(`/api/observations?${params}`),
    q || kind ? [] : api(`/api/sessions?projectSlug=${encodeURIComponent(project)}`),
  ]);
  // A slower reply for an earlier project or query must not overwrite this one.
  if (mine !== loads) return;

  renderResume(sessions);
  renderKinds(rows);
  $('count').textContent = rows.length ? countText(rows.length, q) : '';
  if (!rows.length) {
    $('list').replaceChildren(empty(q || kind ? 'ไม่พบความจำที่ตรงกับที่เลือก ลองใช้คำอื่นหรือกด ทั้งหมด' : 'โปรเจกต์นี้ยังไม่มีความจำ Loci จะเริ่มจดเมื่อคุณทำงานกับ Claude'));
    return;
  }
  // Search results keep their ranking, so they are not split by day.
  if (q) return $('list').replaceChildren(el('ul', { className: 'items' }, ...rows.map((r) => memoryItem(r, true))));

  const groups = new Map();
  const add = (title, row, isPinned) => {
    if (!groups.has(title)) groups.set(title, { isPinned, items: [] });
    groups.get(title).items.push(memoryItem(row, isPinned));
  };
  const pinned = kind ? [] : rows.filter((r) => r.kind === 'instruction');
  for (const r of pinned) add('คำสั่งประจำ Claude เห็นทุกรอบ', r, true);
  for (const r of rows) if (!pinned.includes(r)) add(dayOf(r.ts), r, false);
  $('list').replaceChildren(...[...groups].map(([title, g]) => group(title, g.items, g.isPinned)));
}

// `backticked` runs become <code>, and everything stays a text node.
function inline(tag, text) {
  const parts = text.replace(/\*\*/g, '').split(/`([^`\n]+)`/);
  return el(tag, { className: 'text' }, ...parts.map((part, i) => (i % 2 ? el('code', { textContent: part }) : part)));
}

function parseSummary(summary) {
  const label = /^[ \t]*(?:[-*] )?(?:\*\*)?(Requested|Completed|Next)(?::\*\*|\*\*:|:)[ \t]*/gm;
  // split() with one capture group gives [preamble, label, body, label, body, …]
  const [preamble, ...rest] = summary.split(label);
  const parts = {};
  for (let i = 0; i < rest.length; i += 2) parts[rest[i]] = rest[i + 1].trim();
  return { preamble: preamble.trim(), parts };
}

function summaryBody(summary) {
  const { preamble, parts } = parseSummary(summary);
  const found = SECTION_ORDER.filter((name) => parts[name]);
  if (!found.length) return [inline('p', summary)];
  const list = el('dl');
  for (const name of found) {
    list.append(el('div', { className: name === 'Next' ? 'next' : '' },
      el('dt', { textContent: SECTIONS[name] }), inline('dd', parts[name])));
  }
  return preamble ? [inline('p', preamble), list] : [list];
}

function sessionSpan(s) {
  if (!s.ended_at) return `${when(s.started_at)} ยังไม่จบ`;
  const sameDay = new Date(s.started_at).toDateString() === new Date(s.ended_at).toDateString();
  return `${when(s.started_at)} ถึง ${sameDay ? timeOf(s.ended_at) : when(s.ended_at)}`;
}

function sessionItem(s) {
  const title = el('h3', { textContent: sessionSpan(s) });
  if (!s.summary) return el('li', { className: 'session quiet' }, title, el('span', { textContent: 'ยังไม่มีสรุป' }));
  return el('li', { className: 'session' }, title, ...summaryBody(s.summary));
}

async function loadSessions() {
  if (!project) return;
  const rows = await api(`/api/sessions?projectSlug=${encodeURIComponent(project)}`);
  $('sessionList').replaceChildren(...rows.map(sessionItem));
  if (!rows.length) $('sessionList').append(el('li', {}, empty('โปรเจกต์นี้ยังไม่มีสรุปงาน')));
}

function habitItem(p) {
  const decide = (status) => async () => {
    try { await api('/prefs/decide', { id: p.id, status }); await loadHabits(); } catch (e) { fail(e); }
  };
  const row = el('div', { className: 'row' });
  if (p.status !== 'approved') row.append(button('ใช้นิสัยนี้', decide('approved'), p.status === 'rejected' ? 'act' : 'act primary'));
  if (p.status !== 'rejected') row.append(button(p.status === 'approved' ? 'เลิกใช้' : 'ไม่ใช้', decide('rejected')));
  row.append(confirmButton('ลบ', async () => { await api('/prefs/remove', { id: p.id }); await loadHabits(); }));
  const meta = el('div', { className: 'meta' });
  if (p.sessions) meta.append(el('span', { textContent: `เห็นใน ${p.sessions} รอบ` }));
  if (p.explicit) meta.append(el('span', { textContent: 'คุณสั่งไว้เอง' }));
  meta.append(el('span', { textContent: `p${p.id}` }));
  return el('li', { className: 'habit' }, el('p', { className: 'text', textContent: p.text }), el('div', { className: 'foot' }, meta, row));
}

async function loadHabits() {
  const { learning, preferences } = await api('/prefs');
  const toggle = button(learning ? 'ปิดการเรียนรู้' : 'เปิดการเรียนรู้', async () => {
    try { await api('/learning', { on: !learning }); await loadHabits(); } catch (e) { fail(e); }
  });
  const panel = el('div', { className: 'learning' },
    el('p', {}, el('strong', { textContent: learning ? 'การเรียนรู้เปิดอยู่' : 'การเรียนรู้ปิดอยู่' }),
      el('span', { textContent: learning ? 'Loci สังเกตว่าคุณอยากให้ Claude ทำตัวยังไง แล้วเสนอมาให้ตัดสิน' : 'Loci จะไม่เสนอนิสัยใหม่' })),
    toggle);

  const isPending = (p) => p.status !== 'approved' && p.status !== 'rejected';
  const groups = [
    ['รอคุณตัดสิน', preferences.filter(isPending)],
    ['ใช้อยู่', preferences.filter((p) => p.status === 'approved')],
    ['ไม่ใช้', preferences.filter((p) => p.status === 'rejected')],
  ].filter(([, list]) => list.length).map(([title, list]) => group(`${title} (${list.length})`, list.map(habitItem)));

  $('habitList').replaceChildren(panel, ...(groups.length ? groups : [empty('ยังไม่มีนิสัยที่เสนอให้ Claude')]));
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
  $('hint').textContent = HINTS[tab];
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
  if (!rows.length) $('list').replaceChildren(empty('ยังไม่มีโปรเจกต์ Loci จะเริ่มจดเมื่อคุณทำงานกับ Claude'));
}

function refresh() {
  showHeader();
  ({ memory: loadMemory, sessions: loadSessions, habits: loadHabits })[activeTab()]().catch(fail);
}

for (const b of document.querySelectorAll('nav button')) {
  b.onclick = () => {
    document.querySelectorAll('nav button').forEach((x) => x.classList.toggle('on', x === b));
    for (const id of ['memory', 'sessions', 'habits']) $(id).hidden = id !== b.dataset.tab;
    note('');
    refresh();
  };
}
$('q').oninput = () => { clearTimeout(timer); timer = setTimeout(() => loadMemory().catch(fail), 250); };
$('note').onclick = () => note('');

// A fresh ticket pasted into this tab only changes the part after the #.
window.addEventListener('hashchange', () => {
  if (location.hash.startsWith('#t=')) signIn().then(() => location.reload()).catch(fail);
});

showHeader();
renderKinds([]);
signIn()
  .catch(fail)
  .then(() => {
    loadStatus();
    return loadProjects();
  })
  .catch(fail);
