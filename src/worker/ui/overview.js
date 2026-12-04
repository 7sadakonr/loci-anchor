// The top of the memory tab: what is remembered, what changed lately, what waits.
const DAY_FORMAT = { day: 'numeric', month: 'short', timeZone: 'UTC' };
const dayLabel = (day) => new Date(`${day}T00:00:00Z`).toLocaleDateString(LOCALE, DAY_FORMAT);

const block = (title, ...children) => el('section', { className: 'group' }, el('h3', {}, title), ...children);

let tableOpen = false;

function activity(days) {
  const top = Math.max(0, ...days.map((d) => d.count));
  const columns = days.map((d) => {
    const fill = el('span', { className: 'fill' });
    fill.style.height = `${top ? (d.count / top) * 100 : 0}%`;
    return tipped(el('span', { className: 'column' }, fill), `${dayLabel(d.day)}: ${memories(d.count)}`);
  });
  const table = el('table', {}, el('thead', {}, el('tr', {}, el('th', { textContent: 'Date' }), el('th', { textContent: 'New memories' }))),
    el('tbody', {}, ...days.filter((d) => d.count).map((d) => el('tr', {}, el('td', { textContent: dayLabel(d.day) }), el('td', { textContent: String(d.count) })))));
  const asTable = el('details', { className: 'as-table', open: tableOpen }, el('summary', { textContent: 'View as table' }), table);
  asTable.ontoggle = () => { tableOpen = asTable.open; };
  return el('div', { className: 'activity' },
    el('p', { className: 'scale', textContent: top ? `New memories over ${days.length} days, at most ${top} in a day` : `No new memories in these ${days.length} days` }),
    el('div', { className: 'columns', role: 'img', ariaLabel: `New memories per day over the last ${days.length} days, at most ${top} in a day` }, ...columns),
    el('div', { className: 'ends' }, el('span', { textContent: dayLabel(days[0].day) }), el('span', { textContent: dayLabel(days[days.length - 1].day) })),
    ...(top ? [asTable] : []));
}

const waitingItem = (w) => el('li', { className: 'conflict' },
  el('p', { className: 'text', textContent: `New #${w.id} ${w.text}` }),
  el('p', { className: 'text old', textContent: `Old #${w.otherId} ${w.otherText || ''}` }),
  resolveButtons(w.id));

async function loadOverview() {
  const stale = latest('overview');
  const params = new URLSearchParams({ projectSlug: project, tz: String(-new Date().getTimezoneOffset()) });
  const o = await api(`/api/overview?${params}`);
  if (stale()) return;
  if (!o.total) return $('overviewBody').replaceChildren();

  const counts = [memories(o.total), `${o.active} in use`, `${o.setAside.count} set aside`];
  if (o.waiting.length) counts.push(`${o.waiting.length} waiting on you`);
  const totalsLine = el('p', { className: 'totals' }, ...counts.map((textContent) => el('span', { textContent })));
  const parts = [block('Overview', el('div', { className: 'card' }, totalsLine, activity(o.days)))];
  if (o.waiting.length) parts.push(block('Conflicting standing instructions, waiting on you', el('ul', { className: 'items' }, ...o.waiting.map(waitingItem))));
  $('overviewBody').replaceChildren(...parts);
}
