// The overview tab: what is remembered, what changed lately, what waits.
const DAY_FORMAT = { day: 'numeric', month: 'short', timeZone: 'UTC' };
const dayLabel = (day) => new Date(`${day}T00:00:00Z`).toLocaleDateString('th-TH', DAY_FORMAT);

const block = (title, ...children) => el('section', { className: 'group' }, el('h3', {}, title), ...children);

// Horizontal bars: one series, the value written beside each.
function bars(entries) {
  const top = Math.max(1, ...entries.map((e) => e.count));
  return el('ul', { className: 'bars panel' }, ...entries.map((e) => {
    const fill = el('span', { className: 'fill' });
    fill.style.width = `${(e.count / top) * 100}%`;
    return tipped(el('li', {},
      el('span', { className: `name ${e.mono ? 'file' : ''}`, textContent: e.label }),
      el('span', { className: 'track', ariaHidden: 'true' }, fill),
      el('span', { className: 'value', textContent: String(e.count) })), `${e.title || e.label} ${e.count} รายการ`);
  }));
}

function activity(days) {
  const top = Math.max(0, ...days.map((d) => d.count));
  const columns = days.map((d) => {
    const fill = el('span', { className: 'fill' });
    fill.style.height = `${top ? (d.count / top) * 100 : 0}%`;
    return tipped(el('span', { className: 'column' }, fill), `${dayLabel(d.day)} ${d.count} รายการ`);
  });
  const table = el('table', {}, el('thead', {}, el('tr', {}, el('th', { textContent: 'วันที่' }), el('th', { textContent: 'ความจำใหม่' }))),
    el('tbody', {}, ...days.filter((d) => d.count).map((d) => el('tr', {}, el('td', { textContent: dayLabel(d.day) }), el('td', { textContent: String(d.count) })))));
  return el('div', { className: 'panel' },
    el('p', { className: 'scale', textContent: top ? `สูงสุดวันละ ${top} รายการ` : 'ช่วงนี้ยังไม่มีความจำใหม่' }),
    el('div', { className: 'columns', role: 'img', ariaLabel: `ความจำใหม่รายวันย้อนหลัง ${days.length} วัน สูงสุดวันละ ${top} รายการ` }, ...columns),
    el('div', { className: 'ends' }, el('span', { textContent: dayLabel(days[0].day) }), el('span', { textContent: dayLabel(days[days.length - 1].day) })),
    ...(top ? [el('details', { className: 'as-table' }, el('summary', { textContent: 'ดูเป็นตาราง' }), table)] : []));
}

const waitingItem = (w) => el('li', { className: 'conflict' },
  el('p', { className: 'text', textContent: `อันใหม่ #${w.id} ${w.text}` }),
  el('p', { className: 'text old', textContent: `อันเดิม #${w.otherId} ${w.otherText || ''}` }),
  resolveButtons(w.id));

const setAsideItem = (m) => el('li', { className: 'put-aside' },
  el('p', { className: 'text', textContent: m.text }),
  el('div', { className: 'foot' },
    el('div', { className: 'meta' },
      el('span', { textContent: `#${m.id}` }),
      el('span', { textContent: STATES[m.reason] || m.reason }),
      ...(m.by && m.by !== m.id ? [el('span', { textContent: `ใช้ #${m.by} แทน` })] : [])),
    el('div', { className: 'row' }, restoreButton(m.id))));

async function loadOverview() {
  if (!project) return;
  const stale = latest();
  const params = new URLSearchParams({ projectSlug: project, tz: String(-new Date().getTimezoneOffset()) });
  const o = await api(`/api/overview?${params}`);
  if (stale()) return;
  if (!o.total) return $('overviewBody').replaceChildren(empty('โปรเจกต์นี้ยังไม่มีความจำ Loci จะเริ่มจดเมื่อคุณทำงานกับ Claude'));

  const counts = [`ความจำทั้งหมด ${o.total} รายการ`, `ใช้อยู่ ${o.active}`, `พักไว้ ${o.setAside.count}`, `รอคุณตัดสิน ${o.waiting.length}`];
  const parts = [el('p', { className: 'totals' }, ...counts.map((textContent) => el('span', { textContent })))];
  if (o.waiting.length) parts.push(block('คำสั่งประจำที่ขัดกัน รอคุณตัดสิน', el('ul', { className: 'items' }, ...o.waiting.map(waitingItem))));
  parts.push(block('ความจำใหม่รายวัน', activity(o.days)));
  const kinds = Object.entries(o.byKind).sort((a, b) => b[1] - a[1]);
  if (kinds.length) parts.push(block('ที่ใช้อยู่แยกตามประเภท', bars(kinds.map(([k, count]) => ({ label: KINDS[k] || k, count })))));
  if (o.topFiles.length) parts.push(block('ไฟล์ที่ถูกพูดถึงบ่อย', bars(o.topFiles.map((f) => ({ label: shortPath(f.file), title: f.file, count: f.count, mono: true })))));
  if (o.setAside.recent.length) parts.push(block('พักไว้ล่าสุด', el('ul', { className: 'items' }, ...o.setAside.recent.map(setAsideItem))));
  $('overviewBody').replaceChildren(...parts);
}

TABS.overview = { hint: 'ภาพรวมความจำของโปรเจกต์นี้และเรื่องที่รอคุณตัดสิน', load: loadOverview };
