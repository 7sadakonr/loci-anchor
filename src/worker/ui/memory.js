// The memory tab: search, filters, and every memory with where it stands.
const LIMIT = 200;
let kind = '';
let timer = null;
const openIds = new Set();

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

// Only what Claude is still told to do is held above the list.
const pinnedRows = (rows) => rows.filter((r) => r.kind === 'instruction' && r.state === 'active');

function memoryItem(o, withDate) {
  const li = el('li', { className: isSetAside(o.state) ? 'set-aside' : '' });
  const head = el('summary', {},
    kindCell(o),
    el('span', { className: 'text', textContent: o.text }),
    el('span', { className: 'time', textContent: withDate ? shortDay(o.ts) : timeOf(o.ts) }));

  const meta = memoryMeta(o);
  if (isSetAside(o.state) && o.superseded_by && o.superseded_by !== o.id) {
    meta.append(el('span', { textContent: `${o.state === 'duplicate' ? 'ซ้ำกับ' : 'แทนด้วย'} #${o.superseded_by}` }));
  }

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
  const row = el('div', { className: 'row' }, ...(isSetAside(o.state) ? [restoreButton(o.id)] : []), edit, remove);

  const waiting = o.state === 'waiting'
    ? [el('div', { className: 'versus' }, el('p', { className: 'text', textContent: `อันเดิม #${o.conflicts_with} ${o.otherText || ''}` }), resolveButtons(o.id))]
    : [];

  const details = el('details', { open: openIds.has(o.id) }, head, el('div', { className: 'detail' }, meta, row, ...waiting));
  details.ontoggle = () => { if (details.open) openIds.add(o.id); else openIds.delete(o.id); };
  li.append(details);
  return li;
}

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
  const stale = latest();
  const params = new URLSearchParams({ projectSlug: project, limit: String(LIMIT) });
  const q = $('q').value.trim();
  if (q) params.set('q', q);
  if (kind) params.set('kind', kind);
  const [rows, sessions] = await Promise.all([
    api(`/api/observations?${params}`),
    q || kind ? [] : api(`/api/sessions?projectSlug=${encodeURIComponent(project)}`),
  ]);
  // A slower reply for an earlier project or query must not overwrite this one.
  if (stale()) return;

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
  // What waits on the developer, then what Claude is always told, then the days.
  const waiting = kind ? [] : rows.filter((r) => r.state === 'waiting');
  const pinned = kind ? [] : pinnedRows(rows);
  for (const r of waiting) add('รอคุณตัดสิน', r, true);
  for (const r of pinned) add('คำสั่งประจำ Claude เห็นทุกรอบ', r, true);
  for (const r of rows) if (!pinned.includes(r) && !waiting.includes(r)) add(dayOf(r.ts), r, false);
  $('list').replaceChildren(...[...groups].map(([title, g]) => group(title, g.items, g.isPinned)));
}

TABS.memory = { hint: 'กดที่แถวเพื่ออ่านเต็ม แก้ ลบ หรือกู้คืน', load: loadMemory };

document.addEventListener('DOMContentLoaded', () => {
  renderKinds([]);
  $('q').oninput = () => { clearTimeout(timer); timer = setTimeout(() => loadMemory().catch(fail), 250); };
});
