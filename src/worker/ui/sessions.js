// The summaries tab, and how a session summary is read.
const SECTIONS = { Requested: 'ขอให้ทำ', Completed: 'ทำแล้ว', Next: 'ต่อไป' };
const SECTION_ORDER = ['Next', 'Completed', 'Requested'];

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
  const stale = latest();
  const rows = await api(`/api/sessions?projectSlug=${encodeURIComponent(project)}`);
  if (stale()) return;
  $('sessionList').replaceChildren(...rows.map(sessionItem));
  if (!rows.length) $('sessionList').append(el('li', {}, empty('โปรเจกต์นี้ยังไม่มีสรุปงาน')));
}

TABS.sessions = { hint: 'สรุปของแต่ละรอบที่คุยกับ Claude ใหม่สุดอยู่บน', load: loadSessions };
