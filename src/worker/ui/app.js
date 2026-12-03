// Loci viewer. Every piece of remembered text goes in through textContent, never
// innerHTML: observations come from tool output and may contain markup.
const TOKEN = document.querySelector('meta[name="loci-token"]').content;
const GLYPH = { decision: '◆', instruction: '◆', capture: '○' };
const $ = (id) => document.getElementById(id);

let project = null;
let timer = null;

function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  for (const c of children) node.append(c);
  return node;
}

const note = (text) => { $('note').textContent = text; };

async function api(path, body) {
  // Reads need the token too: /prefs is token-guarded even for GET.
  const headers = { 'x-loci-token': TOKEN };
  const res = await fetch(path, body === undefined ? { headers } : {
    method: 'POST',
    headers: { ...headers, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`${path} ตอบ ${res.status}`);
  return res.json();
}

const when = (ts) => (ts ? new Date(ts).toLocaleString('th-TH') : '—');

// A button that asks again in place instead of opening a browser dialog.
function confirmButton(label, onConfirm) {
  const b = el('button', { className: 'act danger', textContent: label });
  b.onclick = () => {
    if (b.dataset.armed) return onConfirm();
    b.dataset.armed = '1';
    b.textContent = 'กดอีกครั้งเพื่อยืนยัน';
    setTimeout(() => { delete b.dataset.armed; b.textContent = label; }, 3000);
  };
  return b;
}

function memoryCard(o) {
  const text = el('p', { textContent: o.text });
  const meta = el('div', { className: 'meta', textContent: `#${o.id} · ${GLYPH[o.kind] || '●'} ${[o.kind, o.status, o.file, when(o.ts)].filter(Boolean).join(' · ')}` });
  const edit = el('button', { className: 'act', textContent: 'แก้ไข' });
  const card = el('li', { className: `card${o.kind === 'instruction' ? ' instr' : ''}` }, meta, text,
    el('div', { className: 'row' }, edit, confirmButton('ลบ', async () => {
      await api('/forget', { id: o.id });
      note(`ลบ #${o.id} แล้ว`);
      loadMemory();
    })));
  edit.onclick = () => {
    const area = el('textarea', { value: o.text });
    const save = el('button', { className: 'act', textContent: 'บันทึก' });
    const cancel = el('button', { className: 'act', textContent: 'ยกเลิก' });
    save.onclick = async () => {
      const r = await api('/observations/edit', { id: o.id, projectSlug: project, text: area.value });
      note(r.updated ? `แก้ #${o.id} แล้ว ข้อความเดิม: ${r.previous}` : 'แก้ไม่สำเร็จ');
      loadMemory();
    };
    cancel.onclick = loadMemory;
    card.replaceChildren(meta, area, el('div', { className: 'row' }, save, cancel));
  };
  return card;
}

async function loadMemory() {
  if (!project) return;
  const params = new URLSearchParams({ projectSlug: project, limit: '200' });
  if ($('q').value.trim()) params.set('q', $('q').value.trim());
  if ($('kind').value) params.set('kind', $('kind').value);
  const rows = await api(`/api/observations?${params}`);

  const kinds = new Set([...$('kind').options].map((o) => o.value));
  for (const r of rows) if (r.kind && !kinds.has(r.kind)) { kinds.add(r.kind); $('kind').append(el('option', { value: r.kind, textContent: r.kind })); }

  const standing = rows.filter((r) => r.kind === 'instruction');
  $('standing').replaceChildren(...(standing.length ? [el('h3', { textContent: 'คำสั่งประจำ (แสดงบนสุดทุก session)' }), el('ul', { className: 'cards' }, ...standing.map(memoryCard))] : []));
  $('list').replaceChildren(...(rows.filter((r) => r.kind !== 'instruction' || $('kind').value || $('q').value).map(memoryCard)));
  if (!rows.length) $('list').append(el('li', { className: 'meta', textContent: 'ยังไม่มีความจำ' }));
}

async function loadSessions() {
  if (!project) return;
  const rows = await api(`/api/sessions?projectSlug=${encodeURIComponent(project)}`);
  $('sessionList').replaceChildren(...rows.map((s) => el('li', { className: 'card' },
    el('div', { className: 'meta', textContent: `${when(s.started_at)} → ${s.ended_at ? when(s.ended_at) : 'ยังไม่จบ'}` }),
    el('p', { textContent: s.summary || '(ยังไม่มี summary)' }))));
}

async function loadHabits() {
  const { learning, preferences } = await api('/prefs');
  const learn = el('button', { className: 'act', textContent: learning ? 'การเรียนรู้: เปิด (กดเพื่อปิด)' : 'การเรียนรู้: ปิด (กดเพื่อเปิด)' });
  learn.onclick = async () => { await api('/learning', { on: !learning }); loadHabits(); };
  const decide = (id, status) => async () => { await api('/prefs/decide', { id, status }); loadHabits(); };
  const cards = preferences.map((p) => {
    const row = el('div', { className: 'row' });
    if (p.status !== 'approved') row.append(Object.assign(el('button', { className: 'act', textContent: 'อนุมัติ' }), { onclick: decide(p.id, 'approved') }));
    if (p.status !== 'rejected') row.append(Object.assign(el('button', { className: 'act', textContent: 'ปฏิเสธ' }), { onclick: decide(p.id, 'rejected') }));
    row.append(confirmButton('ลบ', async () => { await api('/prefs/remove', { id: p.id }); loadHabits(); }));
    return el('li', { className: 'card' }, el('div', { className: 'meta', textContent: `p${p.id} · ${p.status} · เห็นใน ${p.sessions} session${p.explicit ? ' · คำสั่งประจำ' : ''}` }), el('p', { textContent: p.text }), row);
  });
  $('habitList').replaceChildren(el('li', {}, learn), ...cards);
}

async function loadStatus() {
  try {
    const [s, h] = await Promise.all([api('/stats'), api('/health')]);
    $('status').textContent = `worker ${h.version} · pending ${s.pending}` + (s.missingKeywords ? ` · ไม่มี keywords ${s.missingKeywords}` : '');
  } catch { $('status').textContent = 'worker ไม่ตอบ'; }
}

async function loadProjects() {
  const rows = await api('/api/projects');
  $('projects').replaceChildren(...rows.map((p) => {
    const b = el('button', { className: p.slug === project ? 'on' : '' }, p.slug, el('br'),
      el('small', { textContent: `${p.observations} ความจำ · ${when(p.lastMemoryAt)}` }));
    b.onclick = () => { project = p.slug; $('title').textContent = p.slug; loadProjects(); refresh(); };
    return el('li', {}, b);
  }));
  if (!project && rows.length) { project = rows[0].slug; $('title').textContent = project; loadProjects(); refresh(); }
}

function refresh() {
  const tab = document.querySelector('nav .on').dataset.tab;
  ({ memory: loadMemory, sessions: loadSessions, habits: loadHabits })[tab]().catch((e) => note(e.message));
}

for (const b of document.querySelectorAll('nav button')) {
  b.onclick = () => {
    document.querySelectorAll('nav button').forEach((x) => x.classList.toggle('on', x === b));
    for (const id of ['memory', 'sessions', 'habits']) $(id).hidden = id !== b.dataset.tab;
    refresh();
  };
}
$('q').oninput = () => { clearTimeout(timer); timer = setTimeout(loadMemory, 250); };
$('kind').onchange = loadMemory;

loadStatus();
loadProjects().catch((e) => note(e.message));
