// The graph tab: memories, files and sessions, and what ties them together.
const SVG_NS = 'http://www.w3.org/2000/svg';
const NODE_RADIUS = 8;
const EDGE_NAMES = { replaced: 'ถูกแทนด้วย', duplicate: 'ซ้ำกับ', conflict: 'ขัดกับ', file: 'เกี่ยวกับไฟล์', plan: 'มาจากแผน', session: 'จดในรอบ' };
const NODE_TYPES = { memory: 'ความจำ', file: 'ไฟล์', session: 'รอบที่คุย' };
const SHOW = { file: true, session: true, aside: true };
let selected = null;

function svg(tag, attrs = {}, ...children) {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [name, value] of Object.entries(attrs)) node.setAttribute(name, value);
  node.append(...children);
  return node;
}

function nodeName(n) {
  if (n.type === 'memory') return `#${n.memoryId} ${n.label}`;
  if (n.type === 'file') return n.label;
  return n.ts ? `รอบ ${when(n.ts)}` : 'รอบที่คุย';
}

const LABEL_MAX = 24;
const LABEL_TAIL = 9;

// A name too long for the canvas keeps its start and its end, extension included.
// The tooltip, the list and the panel still say it in full.
function graphLabel(name) {
  const chars = Array.from(name);
  if (chars.length <= LABEL_MAX) return name;
  return `${chars.slice(0, LABEL_MAX - LABEL_TAIL - 1).join('')}…${chars.slice(-LABEL_TAIL).join('')}`;
}

// Centred under its node, except near a side edge where it would be cut off.
function labelAnchor(x, width) {
  if (x < width * 0.1) return 'start';
  return x > width * 0.9 ? 'end' : 'middle';
}

function shape(n) {
  if (n.type === 'file') return svg('rect', { class: 'mark', x: -7, y: -7, width: 14, height: 14, rx: 2 });
  if (n.type === 'session') return svg('path', { class: 'mark', d: 'M0 -9 L9 0 L0 9 L-9 0 Z' });
  return svg('circle', { class: 'mark', r: NODE_RADIUS });
}

function drawNode(n, width, choose) {
  const parts = [svg('circle', { class: 'hit', r: 14 })];
  if (n.state === 'waiting') parts.push(svg('circle', { class: 'ring', r: NODE_RADIUS + 5 }));
  parts.push(shape(n));
  if (n.type === 'file') {
    const anchor = labelAnchor(n.x, width);
    parts.push(svg('text', { x: { start: -7, middle: 0, end: 7 }[anchor], y: 22, 'text-anchor': anchor }, graphLabel(n.label)));
  }
  const g = svg('g', { class: `node ${n.type} ${n.state && isSetAside(n.state) ? 'out' : ''}`, transform: `translate(${n.x} ${n.y})` }, ...parts);
  g.addEventListener('click', () => choose(n.id));
  return tipped(g, nodeName(n));
}

function drawEdge(edge, from, to) {
  // A replacement ends short of the newer memory so its arrow stays visible.
  const length = Math.hypot(to.x - from.x, to.y - from.y) || 1;
  const cut = edge.type === 'replaced' ? Math.min(NODE_RADIUS + 3, length / 2) / length : 0;
  const line = svg('line', {
    class: `edge ${edge.type}`, x1: from.x, y1: from.y,
    x2: to.x - (to.x - from.x) * cut, y2: to.y - (to.y - from.y) * cut,
  });
  if (edge.type === 'replaced') line.setAttribute('marker-end', 'url(#arrow)');
  return line;
}

function swatch(kind) {
  if (kind.edge) {
    const line = svg('line', { class: `edge ${kind.edge}`, x1: 1, y1: 8, x2: 27, y2: 8 });
    return svg('svg', { viewBox: '0 0 28 16', width: 28, height: 16, 'aria-hidden': 'true' }, line);
  }
  const parts = kind.waiting ? [svg('circle', { class: 'ring', r: 7 }), svg('circle', { class: 'mark', r: 4 })] : [shape(kind)];
  return svg('svg', { viewBox: '-10 -10 20 20', width: 16, height: 16, 'aria-hidden': 'true' },
    svg('g', { class: `node ${kind.type} ${kind.out ? 'out' : ''}` }, ...parts));
}

function legend() {
  const entries = [
    [{ type: 'memory' }, 'ความจำที่ใช้อยู่'], [{ type: 'memory', out: true }, 'ความจำที่พักไว้'],
    [{ type: 'memory', waiting: true }, 'รอคุณตัดสิน'], [{ type: 'file' }, 'ไฟล์หรือแผน'], [{ type: 'session' }, 'รอบที่คุย'],
    [{ edge: 'replaced' }, 'ถูกแทนด้วย (ลูกศรชี้อันใหม่)'], [{ edge: 'conflict' }, 'ขัดกัน'], [{ edge: 'duplicate' }, 'ซ้ำกัน'], [{ edge: 'file' }, 'เกี่ยวข้องกัน'],
  ];
  return el('ul', { className: 'legend' }, ...entries.map(([kind, label]) => el('li', {}, swatch(kind), el('span', { textContent: label }))));
}

const hiddenNode = (n) => (n.type === 'memory' ? !SHOW.aside && isSetAside(n.state) : !SHOW[n.type]);

function filters(apply) {
  const options = [['file', 'ไฟล์และแผน'], ['session', 'รอบที่คุย'], ['aside', 'ความจำที่พักไว้']];
  return el('fieldset', { className: 'show' }, el('legend', { textContent: 'แสดงในกราฟ' }), ...options.map(([key, label]) => {
    const box = el('input', { type: 'checkbox', checked: SHOW[key] });
    box.onchange = () => { SHOW[key] = box.checked; apply(); };
    return el('label', {}, box, label);
  }));
}

async function describe(node, links, choose) {
  const title = el('h3', { textContent: node.type === 'memory' ? `ความจำ #${node.memoryId}` : NODE_TYPES[node.type] });
  const parts = [title];
  if (node.type === 'memory') {
    const [row] = await api(`/observations?${new URLSearchParams({ projectSlug: project, ids: String(node.memoryId) })}`);
    parts.push(el('p', { className: 'text', textContent: row ? row.text : node.label }));
    const meta = memoryMeta({ ...row, id: node.memoryId, ts: node.ts, kind: node.kind, state: node.state, score: node.score });
    meta.prepend(el('span', { textContent: KINDS[node.kind] || node.kind || 'อื่นๆ' }), el('span', { textContent: STATES[node.state] || node.state }));
    parts.push(meta);
    if (isSetAside(node.state)) parts.push(el('div', { className: 'row' }, restoreButton(node.memoryId)));
    if (node.state === 'waiting') parts.push(resolveButtons(node.memoryId));
  } else {
    parts.push(el('p', { className: `text ${node.type === 'file' ? 'file' : ''}`, textContent: node.type === 'file' ? node.path : nodeName(node) }));
  }
  if (links.length) {
    parts.push(el('ul', { className: 'links' }, ...links.map(({ other, phrase }) =>
      el('li', {}, el('span', { textContent: phrase }), button(nodeName(other), () => choose(other.id), 'link')))));
  }
  return parts;
}

// What ties a node to the others, worded from that node's side.
function linksOf(id, edges, byId) {
  return edges.filter((e) => e.source === id || e.target === id).map((e) => {
    const outward = e.source === id;
    const other = byId.get(outward ? e.target : e.source);
    if (outward || e.type === 'conflict') return { other, phrase: EDGE_NAMES[e.type] };
    const phrase = { replaced: 'มาแทน', duplicate: 'มีอันซ้ำ', file: 'ความจำ', plan: 'ความจำจากแผนนี้', session: 'ความจำ' }[e.type];
    return { other, phrase };
  });
}

function drawGraph(g) {
  const byId = new Map(g.nodes.map((n) => [n.id, n]));
  const panel = el('div', { className: 'panel chosen', ariaLive: 'polite' });
  const arrow = svg('marker', { id: 'arrow', viewBox: '0 0 8 8', refX: 6, refY: 4, markerWidth: 5, markerHeight: 5, orient: 'auto' },
    svg('path', { class: 'head', d: 'M0 0 L8 4 L0 8 Z' }));
  const lines = g.edges.map((e) => [e, drawEdge(e, byId.get(e.source), byId.get(e.target))]);
  const marks = g.nodes.map((n) => [n, drawNode(n, g.width, (id) => choose(id))]);
  const picks = g.nodes.map((n) => {
    const b = button(nodeName(n), () => choose(n.id), 'pick');
    return [n, el('li', {}, el('span', { className: 'type', textContent: NODE_TYPES[n.type] }), b), b];
  });

  function apply() {
    const near = new Set([selected]);
    for (const e of g.edges) {
      if (e.source === selected) near.add(e.target);
      if (e.target === selected) near.add(e.source);
    }
    for (const [n, mark] of marks) {
      mark.classList.toggle('gone', hiddenNode(n));
      mark.classList.toggle('dim', Boolean(selected) && !near.has(n.id));
      mark.classList.toggle('picked', n.id === selected);
    }
    for (const [e, line] of lines) {
      line.classList.toggle('gone', hiddenNode(byId.get(e.source)) || hiddenNode(byId.get(e.target)));
      line.classList.toggle('dim', Boolean(selected) && e.source !== selected && e.target !== selected);
    }
    for (const [n, li, b] of picks) {
      li.hidden = hiddenNode(n);
      b.setAttribute('aria-pressed', String(n.id === selected));
    }
  }

  async function show() {
    const id = selected;
    if (!id) return panel.replaceChildren(el('p', { className: 'quiet', textContent: 'ยังไม่ได้เลือกอะไร กดที่จุดในกราฟหรือชื่อในรายการด้านล่าง' }));
    panel.replaceChildren(el('p', { className: 'quiet', textContent: 'กำลังเปิด' }));
    const parts = await describe(byId.get(id), linksOf(id, g.edges, byId), (next) => choose(next));
    if (id !== selected) return;
    panel.replaceChildren(button('ปิด', () => choose(null), 'link close'), ...parts);
  }

  function choose(id) {
    selected = id === selected ? null : id;
    apply();
    show().catch(fail);
  }

  if (!byId.has(selected)) selected = null;
  apply();
  show().catch(fail);

  const canvas = svg('svg', { viewBox: `0 0 ${g.width} ${g.height}`, role: 'img', 'aria-label': `กราฟความจำ ${g.shown} รายการ รายละเอียดอยู่ในรายการด้านล่าง` },
    svg('defs', {}, arrow), ...lines.map(([, line]) => line), ...marks.map(([, mark]) => mark));
  const shownText = g.truncated ? `แสดง ${g.shown} จาก ${g.total} ความจำ เลือกเรื่องที่รอตัดสินและคะแนนสูงก่อน` : `ความจำ ${g.shown} รายการ`;
  return [
    el('p', { className: 'count', textContent: shownText }),
    filters(apply),
    el('div', { className: 'canvas' }, canvas),
    legend(),
    panel,
    el('section', { className: 'group' }, el('h3', { textContent: 'รายการในกราฟ' }), el('ul', { className: 'items picks' }, ...picks.map(([, li]) => li))),
  ];
}

async function loadGraph() {
  if (!project) return;
  const stale = latest();
  const g = await api(`/api/graph?${new URLSearchParams({ projectSlug: project })}`);
  if (stale()) return;
  if (!g.nodes.length) return $('graphBody').replaceChildren(empty('โปรเจกต์นี้ยังไม่มีความจำให้วาดกราฟ'));
  $('graphBody').replaceChildren(...drawGraph(g));
}

TABS.graph = { hint: 'กดที่จุดเพื่อดูว่าความจำไหนเกี่ยวกับอะไร', load: loadGraph };
