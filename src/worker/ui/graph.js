// The graph view of the memory tab: memories, the files they share, and what replaced or disputes what.
const SVG_NS = 'http://www.w3.org/2000/svg';
const NODE_RADIUS = 8;
const EDGE_NAMES = { replaced: 'Replaced by', duplicate: 'Duplicate of', conflict: 'Conflicts with', file: 'Touches file' };
// A repeat points at the one that stays, the same as a replacement.
const ARROWED = ['replaced', 'duplicate'];
let selected = null;

function svg(tag, attrs = {}, ...children) {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [name, value] of Object.entries(attrs)) node.setAttribute(name, value);
  node.append(...children);
  return node;
}

const nodeName = (n) => (n.type === 'memory' ? `#${n.memoryId} ${n.label}` : n.label);

const LABEL_MAX = 24;
const LABEL_TAIL = 9;

// A name too long for the canvas keeps its start and its end, extension included.
// The tooltip and the panel still say it in full.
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
  const g = svg('g', {
    class: `node ${n.type} ${n.state && isSetAside(n.state) ? 'out' : ''}`, transform: `translate(${n.x} ${n.y})`,
    tabindex: 0, role: 'button', 'aria-label': nodeName(n),
  }, ...parts);
  g.addEventListener('click', () => choose(n.id));
  g.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter' && event.key !== ' ') return;
    event.preventDefault();
    choose(n.id);
  });
  return tipped(g, nodeName(n));
}

function drawEdge(edge, from, to) {
  // A replacement ends short of the newer memory so its arrow stays visible.
  const length = Math.hypot(to.x - from.x, to.y - from.y) || 1;
  const arrowed = ARROWED.includes(edge.type);
  const cut = arrowed ? Math.min(NODE_RADIUS + 3, length / 2) / length : 0;
  const line = svg('line', {
    class: `edge ${edge.type}`, x1: from.x, y1: from.y,
    x2: to.x - (to.x - from.x) * cut, y2: to.y - (to.y - from.y) * cut,
  });
  if (arrowed) line.setAttribute('marker-end', 'url(#arrow)');
  return line;
}

function swatch(kind) {
  if (kind.edge) {
    const line = svg('line', { class: `edge ${kind.edge}`, x1: 1, y1: 8, x2: 27, y2: 8 });
    return svg('svg', { viewBox: '0 0 28 16', width: 28, height: 16, 'aria-hidden': 'true' }, line);
  }
  return svg('svg', { viewBox: '-10 -10 20 20', width: 16, height: 16, 'aria-hidden': 'true' },
    svg('g', { class: `node ${kind.type}` }, shape(kind)));
}

function legend() {
  const entries = [
    [{ type: 'memory' }, 'Memory (hollow = set aside)'], [{ type: 'file' }, 'File'],
    [{ edge: 'conflict' }, 'Conflict, waiting on you'], [{ edge: 'replaced' }, 'Replaced (arrow points to the newer one)'],
  ];
  return el('ul', { className: 'legend' }, ...entries.map(([kind, label]) => el('li', {}, swatch(kind), el('span', { textContent: label }))));
}

async function describe(node, links, choose) {
  const title = el('h3', { textContent: node.type === 'memory' ? `Memory #${node.memoryId}` : 'File' });
  const parts = [title];
  if (node.type === 'memory') {
    const [row] = await api(`/observations?${new URLSearchParams({ projectSlug: project, ids: String(node.memoryId) })}`);
    parts.push(el('p', { className: 'text', textContent: row ? row.text : node.label }));
    const meta = memoryMeta({ ...row, id: node.memoryId, ts: node.ts, kind: node.kind, state: node.state, score: node.score });
    meta.prepend(el('span', { textContent: KINDS[node.kind] || node.kind || 'Other' }), el('span', { textContent: STATES[node.state] || node.state }));
    parts.push(meta);
    if (isSetAside(node.state)) parts.push(el('div', { className: 'row' }, restoreButton(node.memoryId)));
    if (node.state === 'waiting') parts.push(resolveButtons(node.memoryId));
  } else {
    parts.push(el('p', { className: 'text file', textContent: node.path }));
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
    const phrase = { replaced: 'Replaces', duplicate: 'Has duplicate', file: 'Memory' }[e.type];
    return { other, phrase };
  });
}

function drawGraph(g) {
  const byId = new Map(g.nodes.map((n) => [n.id, n]));
  const panel = el('div', { className: 'chosen', ariaLive: 'polite' });
  const arrow = svg('marker', { id: 'arrow', viewBox: '0 0 8 8', refX: 6, refY: 4, markerWidth: 5, markerHeight: 5, orient: 'auto' },
    svg('path', { class: 'head', d: 'M0 0 L8 4 L0 8 Z' }));
  const lines = g.edges.map((e) => [e, drawEdge(e, byId.get(e.source), byId.get(e.target))]);
  const marks = g.nodes.map((n) => [n, drawNode(n, g.width, (id) => choose(id))]);

  function apply() {
    const near = new Set([selected]);
    for (const e of g.edges) {
      if (e.source === selected) near.add(e.target);
      if (e.target === selected) near.add(e.source);
    }
    for (const [n, mark] of marks) {
      mark.classList.toggle('dim', Boolean(selected) && !near.has(n.id));
      mark.classList.toggle('picked', n.id === selected);
      mark.setAttribute('aria-pressed', String(n.id === selected));
    }
    for (const [e, line] of lines) line.classList.toggle('dim', Boolean(selected) && e.source !== selected && e.target !== selected);
  }

  async function show() {
    const id = selected;
    if (!id) return panel.replaceChildren(el('p', { className: 'quiet', textContent: 'Press a point, or Tab then Enter, to see details' }));
    panel.replaceChildren(el('p', { className: 'quiet', textContent: 'Opening' }));
    const parts = await describe(byId.get(id), linksOf(id, g.edges, byId), (next) => choose(next));
    if (id !== selected) return;
    panel.replaceChildren(button('Close', () => choose(null), 'link close'), ...parts);
  }

  function choose(id) {
    selected = id === selected ? null : id;
    apply();
    show().catch(fail);
  }

  if (!byId.has(selected)) selected = null;
  apply();
  show().catch(fail);

  const canvas = svg('svg', { viewBox: `0 0 ${g.width} ${g.height}`, role: 'group', 'aria-label': `Memory graph, ${g.shown} of ${g.total}` },
    svg('defs', {}, arrow), ...lines.map(([, line]) => line), ...marks.map(([, mark]) => mark));
  const shownText = `Showing ${g.shown} of ${memories(g.total)}: those that share a file, replace one another or conflict`;
  return [
    el('p', { className: 'count', textContent: shownText }),
    el('div', { className: 'canvas' }, canvas),
    legend(),
    panel,
  ];
}

async function loadGraph() {
  const stale = latest('graph');
  const g = await api(`/api/graph?${new URLSearchParams({ projectSlug: project })}`);
  if (stale()) return;
  if (!g.nodes.length) return $('graphBody').replaceChildren(empty(g.total ? 'No linked memories yet. Read them in the list' : 'No memories in this project to draw yet'));
  // Read again in place, the canvas stays where it was scrolled to.
  const before = $('graphBody').querySelector('.canvas');
  const kept = before?.clientWidth ? before.scrollLeft : null;
  $('graphBody').replaceChildren(...drawGraph(g));
  // The layout is centred, so a canvas too wide for the screen opens on its middle.
  const canvas = $('graphBody').querySelector('.canvas');
  canvas.scrollLeft = kept ?? (canvas.scrollWidth - canvas.clientWidth) / 2;
}
