// The timeline tab: memories by session, with what replaced what.
const TIMELINE_STEP = 20;
const TIMELINE_MAX = 500;
let timelineLimit = TIMELINE_STEP;
let timelineProject = null;
const openRounds = new Set();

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
  const details = el('details', { open: openRounds.has(m.id) }, head, body);
  details.ontoggle = () => { if (details.open) openRounds.add(m.id); else openRounds.delete(m.id); };
  return el('li', { className: isSetAside(m.state) ? 'set-aside' : '' }, details);
}

function roundTitle(s) {
  if (s.id === null) return 'ความจำที่ไม่ผูกกับรอบไหน';
  return s.started_at ? sessionSpan(s) : `รอบล่าสุดเมื่อ ${when(s.latest)}`;
}

const round = (s) => el('li', { className: 'round' },
  el('h3', { textContent: roundTitle(s) }),
  ...(s.summary ? [inline('p', s.summary.replace(/^[\s*-]*(Requested|Completed|Next)[\s*]*:[\s*]*/, ''))] : []),
  el('ul', { className: 'items' }, ...s.memories.map(roundMemory)));

async function loadTimeline() {
  if (!project) return;
  if (timelineProject !== project) {
    timelineProject = project;
    timelineLimit = TIMELINE_STEP;
  }
  const stale = latest();
  const params = new URLSearchParams({ projectSlug: project, limit: String(timelineLimit) });
  const { sessions, more } = await api(`/api/timeline?${params}`);
  if (stale()) return;
  if (!sessions.length) return $('timelineBody').replaceChildren(empty('โปรเจกต์นี้ยังไม่มีความจำให้เรียงตามเวลา'));
  const parts = [el('ol', { className: 'rounds' }, ...sessions.map(round))];
  if (more && timelineLimit < TIMELINE_MAX) {
    parts.push(button('ดูรอบที่เก่ากว่า', () => {
      timelineLimit = Math.min(timelineLimit + TIMELINE_STEP, TIMELINE_MAX);
      loadTimeline().catch(fail);
    }));
  } else if (more) {
    parts.push(el('p', { className: 'empty', textContent: `แสดง ${TIMELINE_MAX} รอบล่าสุด รอบที่เก่ากว่านั้นค้นได้ในแท็บความจำ` }));
  }
  $('timelineBody').replaceChildren(...parts);
}

TABS.timeline = { hint: 'ความจำเรียงตามรอบที่คุยกับ Claude กดที่แถวเพื่อดูสายการแทนที่', load: loadTimeline };
