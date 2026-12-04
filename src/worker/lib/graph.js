import path from 'node:path';
import { topByScore, shownScore } from './score.js';
import { stateOf } from './memory-state.js';

const LABEL_CHARS = 80;

/**
 * How two memories are tied, as {source: the row, target: the other id, type}.
 * A turned-down memory points at itself, so it is tied to nothing.
 */
function tie(row) {
  const state = stateOf(row);
  if (state === 'waiting') return { source: row.id, target: row.conflicts_with, type: 'conflict' };
  if (state === 'active' || row.superseded_by === row.id) return null;
  return { source: row.id, target: row.superseded_by, type: state === 'duplicate' ? 'duplicate' : 'replaced' };
}

/**
 * A lookup from a memory id to every memory tied to it through replacements,
 * repeats and open conflicts, oldest first.
 */
export function lineages(memories) {
  const byId = new Map(memories.map((row) => [row.id, row]));
  const neighbours = new Map();
  const join = (a, b) => (neighbours.get(a) ?? neighbours.set(a, []).get(a)).push(b);
  for (const row of memories) {
    const link = tie(row);
    if (!link || !byId.has(link.target)) continue;
    join(link.source, link.target);
    join(link.target, link.source);
  }
  return (id) => {
    if (!byId.has(id)) return [];
    const seen = new Set([id]);
    for (const current of seen) for (const next of neighbours.get(current) ?? []) seen.add(next);
    return [...seen].map((found) => byId.get(found)).sort((a, b) => String(a.ts).localeCompare(String(b.ts)) || a.id - b.id);
  };
}

export const lineage = (memories, id) => lineages(memories)(id);

// A file several memories are about is drawn as a point they all lead to. A
// file with one memory shows no relation, so it is left out.
function hubsFor(rows) {
  const members = new Map();
  for (const { file } of rows) if (file) members.set(file, (members.get(file) ?? 0) + 1);
  return new Set([...members].filter(([, count]) => count > 1).map(([file]) => file));
}

const clip = (text) => {
  const line = String(text ?? '').replace(/\s+/g, ' ').trim();
  return line.length > LABEL_CHARS ? `${line.slice(0, LABEL_CHARS)}…` : line;
};

// The order memories are drawn in: those waiting on the developer, then what
// they dispute, then the highest scoring of the rest.
function ranked(memories, now, limit) {
  const byId = new Map(memories.map((row) => [row.id, row]));
  const waiting = topByScore(memories.filter((row) => stateOf(row) === 'waiting'), now, limit);
  const first = new Set(waiting);
  for (const row of waiting) {
    const other = byId.get(row.conflicts_with);
    if (other) first.add(other);
  }
  return [...first, ...topByScore(memories.filter((row) => !first.has(row)), now, limit)];
}

// What each memory could be joined to: the memories tied to it, and those about
// the same file.
function partners(memories) {
  const byId = new Map(memories.map((row) => [row.id, row]));
  const found = new Map();
  const add = (a, b) => (found.get(a) ?? found.set(a, new Set()).get(a)).add(b);
  const files = new Map();
  for (const row of memories) {
    const link = tie(row);
    if (link && byId.has(link.target)) {
      add(row, byId.get(link.target));
      add(byId.get(link.target), row);
    }
    if (row.file) (files.get(row.file) ?? files.set(row.file, []).get(row.file)).push(row);
  }
  // Each member is given its neighbours in the list, which is enough to find one.
  for (const members of files.values()) {
    for (let i = 1; i < members.length; i++) {
      add(members[i - 1], members[i]);
      add(members[i], members[i - 1]);
    }
  }
  return found;
}

// Takes memories in drawing order, each with something to join it to, until the
// points run out. A memory tied to nothing says nothing on a graph.
function choose(memories, now, limit) {
  const near = partners(memories);
  const order = ranked(memories.filter((row) => near.has(row)), now, memories.length);
  const rank = new Map(order.map((row, i) => [row, i]));
  const chosen = new Set();
  for (const row of order) {
    if (chosen.has(row)) continue;
    const others = [...near.get(row)];
    const joined = others.some((other) => chosen.has(other));
    const adding = joined ? [row] : [row, others.sort((a, b) => rank.get(a) - rank.get(b))[0]];
    const next = [...chosen, ...adding];
    if (next.length + hubsFor(next).size <= limit) for (const found of adding) chosen.add(found);
  }
  return [...chosen];
}

/**
 * Memories that are tied to one another or share a file, as at most `limit` points.
 */
export function buildGraph(memories, { now, limit = 30 }) {
  const chosen = choose(memories, now, limit);
  const hubs = hubsFor(chosen);

  const nodes = chosen.map((row) => ({
    id: `m:${row.id}`,
    type: 'memory',
    memoryId: row.id,
    kind: row.kind,
    state: stateOf(row),
    label: clip(row.text),
    ts: row.ts,
    score: shownScore(row, now),
  }));
  const hubNodes = [...hubs].sort().map((file) => ({ id: `f:${file}`, type: 'file', path: file, label: path.basename(file) }));

  const shown = new Set(chosen.map((row) => row.id));
  const edges = [];
  for (const row of chosen) {
    const link = tie(row);
    if (link && shown.has(link.target)) edges.push({ source: `m:${link.source}`, target: `m:${link.target}`, type: link.type });
    if (hubs.has(row.file)) edges.push({ source: `m:${row.id}`, target: `f:${row.file}`, type: 'file' });
  }

  return { nodes: [...nodes, ...hubNodes], edges, total: memories.length, shown: chosen.length, truncated: chosen.length < memories.length };
}

const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5));
const MARGIN = 0.05;

/**
 * Copies of `nodes` with x and y inside width × height: a force layout run to
 * the end, from a fixed starting spiral so the same memories always land in the
 * same places.
 */
export function layout(nodes, edges, { width, height, iterations = 250 }) {
  if (nodes.length <= 1) return nodes.map((node) => ({ ...node, x: width / 2, y: height / 2 }));
  const spacing = Math.sqrt((width * height) / nodes.length);
  const points = nodes.map((_, i) => {
    const radius = spacing * 0.5 * Math.sqrt(i + 0.5);
    return { x: radius * Math.cos(i * GOLDEN_ANGLE), y: radius * Math.sin(i * GOLDEN_ANGLE) };
  });
  const at = new Map(nodes.map((node, i) => [node.id, i]));
  const springs = edges.map((e) => [at.get(e.source), at.get(e.target)]).filter(([a, b]) => a !== undefined && b !== undefined);

  for (let step = 0; step < iterations; step++) {
    const moves = points.map((p) => ({ x: -p.x * 0.05, y: -p.y * 0.05 * (width / height) }));
    for (let i = 0; i < points.length; i++) {
      for (let j = i + 1; j < points.length; j++) {
        const dx = points[i].x - points[j].x;
        const dy = points[i].y - points[j].y;
        const squared = Math.max(dx * dx + dy * dy, 0.01);
        const push = (spacing * spacing * 0.5) / squared;
        moves[i].x += dx * push; moves[i].y += dy * push;
        moves[j].x -= dx * push; moves[j].y -= dy * push;
      }
    }
    for (const [a, b] of springs) {
      const dx = points[b].x - points[a].x;
      const dy = points[b].y - points[a].y;
      const pull = Math.hypot(dx, dy) / spacing * 0.3;
      moves[a].x += dx * pull; moves[a].y += dy * pull;
      moves[b].x -= dx * pull; moves[b].y -= dy * pull;
    }
    // Cooling: each step may move a node less than the one before.
    const reach = spacing * (1 - step / iterations);
    points.forEach((p, i) => {
      const length = Math.hypot(moves[i].x, moves[i].y);
      if (!length) return;
      const scale = Math.min(length, reach) / length;
      p.x += moves[i].x * scale;
      p.y += moves[i].y * scale;
    });
  }

  // A few points stretched to the corners of the frame look unrelated.
  const spread = Math.min(1, Math.max(0.35, nodes.length / 20));
  const fit = (axis, size) => {
    const values = points.map((p) => p[axis]);
    const low = Math.min(...values);
    const span = Math.max(...values) - low;
    const used = size * spread * (1 - 2 * MARGIN);
    return (value) => (span ? Math.round((size / 2 + ((value - low) / span - 0.5) * used) * 10) / 10 : size / 2);
  };
  const fitX = fit('x', width);
  const fitY = fit('y', height);
  return nodes.map((node, i) => ({ ...node, x: fitX(points[i].x), y: fitY(points[i].y) }));
}
