// The history tab: one entry for each round with Claude, its summary and what was noted.
const HISTORY_STEP = 20;
const HISTORY_MAX = 500;
let historyLimit = HISTORY_STEP;
let historyProject = null;
const openMemories = new Set();
const openRounds = new Set();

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

function chainList(chain, current) {
  return el('div', { className: 'chain' },
    el('h4', { textContent: 'สายการแทนที่ เก่าไปใหม่' }),
    el('ol', {}, ...chain.map((m) => el('li', { className: m.id === current ? 'current' : '' },
      el('span', { className: 'meta' }, el('span', { textContent: `#${m.id}` }), el('span', { textContent: STATES[m.state] || m.state }), el('span', { textContent: shortDay(m.ts) })),
      el('p', { className: 'text', textContent: m.text })))));
}

function roundMemory(m) {
  const head = el('summary', {},
    kindCell(m),
    el('span', { className: 'text', textContent: m.text }),
    el('span', { className: 'time', textContent: timeOf(m.ts) }));
  const row = el('div', { className: 'row' }, ...(isSetAside(m.state) ? [restoreButton(m.id)] : []));
  const body = el('div', { className: 'detail' }, memoryMeta(m), row, ...(m.chain ? [chainList(m.chain, m.id)] : []));
  const details = el('details', { open: openMemories.has(m.id) }, head, body);
  details.ontoggle = () => { if (details.open) openMemories.add(m.id); else openMemories.delete(m.id); };
  return el('li', { className: isSetAside(m.state) ? 'set-aside' : '' }, details);
}

function roundTitle(s) {
  if (s.id === null) return 'ความจำที่ไม่ผูกกับรอบไหน';
  return s.started_at ? sessionSpan(s) : `รอบล่าสุดเมื่อ ${when(s.latest)}`;
}

function roundMemories(s) {
  const key = String(s.id);
  const fold = el('details', { className: 'memories', open: openRounds.has(key) },
    el('summary', { textContent: `ความจำ ${s.memories.length} รายการ` }),
    el('ul', { className: 'items' }, ...s.memories.map(roundMemory)));
  fold.ontoggle = () => { if (fold.open) openRounds.add(key); else openRounds.delete(key); };
  return fold;
}

const round = (s) => el('li', { className: 'round' },
  el('h3', { textContent: roundTitle(s) }),
  ...(s.summary ? summaryBody(s.summary) : []),
  ...(s.memories.length ? [roundMemories(s)] : []));

function forgetHistory() {
  historyProject = null;
  openMemories.clear();
  openRounds.clear();
}

async function loadHistory() {
  if (!project) return;
  if (historyProject !== project) {
    forgetHistory();
    historyProject = project;
    historyLimit = HISTORY_STEP;
    $('historyBody').replaceChildren();
  }
  const stale = latest('history');
  const params = new URLSearchParams({ projectSlug: project, limit: String(historyLimit) });
  const { sessions, more } = await api(`/api/timeline?${params}`);
  if (stale()) return;
  if (!sessions.length) return $('historyBody').replaceChildren(empty('โปรเจกต์นี้ยังไม่มีประวัติ'));
  const parts = [el('ol', { className: 'rounds' }, ...sessions.map(round))];
  if (more && historyLimit < HISTORY_MAX) {
    parts.push(button('ดูรอบที่เก่ากว่า', () => {
      historyLimit = Math.min(historyLimit + HISTORY_STEP, HISTORY_MAX);
      loadHistory().catch(fail);
    }));
  } else if (more) {
    parts.push(el('p', { className: 'empty', textContent: `แสดง ${HISTORY_MAX} รอบล่าสุด รอบที่เก่ากว่านั้นค้นได้ในแท็บความจำ` }));
  }
  $('historyBody').replaceChildren(...parts);
}

TABS.history = { hint: 'สรุปของแต่ละรอบที่คุยกับ Claude ใหม่สุดอยู่บน กดดูความจำของรอบนั้น', load: loadHistory };
