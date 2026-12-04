// The top of the memory tab: what is remembered, what changed lately, what waits.
const DAY_FORMAT = { day: 'numeric', month: 'short', timeZone: 'UTC' };
const dayLabel = (day) => new Date(`${day}T00:00:00Z`).toLocaleDateString('th-TH', DAY_FORMAT);

const block = (title, ...children) => el('section', { className: 'group' }, el('h3', {}, title), ...children);

function activity(days) {
  const top = Math.max(0, ...days.map((d) => d.count));
  const columns = days.map((d) => {
    const fill = el('span', { className: 'fill' });
    fill.style.height = `${top ? (d.count / top) * 100 : 0}%`;
    return tipped(el('span', { className: 'column' }, fill), `${dayLabel(d.day)} ${d.count} รายการ`);
  });
  const table = el('table', {}, el('thead', {}, el('tr', {}, el('th', { textContent: 'วันที่' }), el('th', { textContent: 'ความจำใหม่' }))),
    el('tbody', {}, ...days.filter((d) => d.count).map((d) => el('tr', {}, el('td', { textContent: dayLabel(d.day) }), el('td', { textContent: String(d.count) })))));
  return el('div', { className: 'activity' },
    el('p', { className: 'scale', textContent: top ? `ความจำใหม่ ${days.length} วัน สูงสุดวันละ ${top}` : `${days.length} วันนี้ยังไม่มีความจำใหม่` }),
    el('div', { className: 'columns', role: 'img', ariaLabel: `ความจำใหม่รายวันย้อนหลัง ${days.length} วัน สูงสุดวันละ ${top} รายการ` }, ...columns),
    el('div', { className: 'ends' }, el('span', { textContent: dayLabel(days[0].day) }), el('span', { textContent: dayLabel(days[days.length - 1].day) })),
    ...(top ? [el('details', { className: 'as-table' }, el('summary', { textContent: 'ดูเป็นตาราง' }), table)] : []));
}

const waitingItem = (w) => el('li', { className: 'conflict' },
  el('p', { className: 'text', textContent: `อันใหม่ #${w.id} ${w.text}` }),
  el('p', { className: 'text old', textContent: `อันเดิม #${w.otherId} ${w.otherText || ''}` }),
  resolveButtons(w.id));

async function loadOverview() {
  const stale = latest('overview');
  const params = new URLSearchParams({ projectSlug: project, tz: String(-new Date().getTimezoneOffset()) });
  const o = await api(`/api/overview?${params}`);
  if (stale()) return;
  if (!o.total) return $('overviewBody').replaceChildren();

  const counts = [`ความจำ ${o.total} รายการ`, `ใช้อยู่ ${o.active}`, `พักไว้ ${o.setAside.count}`];
  if (o.waiting.length) counts.push(`รอคุณตัดสิน ${o.waiting.length}`);
  const parts = [el('p', { className: 'totals' }, ...counts.map((textContent) => el('span', { textContent }))), activity(o.days)];
  if (o.waiting.length) parts.push(block('คำสั่งประจำที่ขัดกัน รอคุณตัดสิน', el('ul', { className: 'items' }, ...o.waiting.map(waitingItem))));
  $('overviewBody').replaceChildren(...parts);
}
