import path from 'node:path';
import { topByScore, shownScore } from './score.js';
import { stateOf } from './memory-state.js';

const LABEL_CHARS = 80;
const HUB_ORDER = { file: 0, session: 1 };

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

// What a memory shares with others: a file it is about, a plan it came from, a
// session it was written in. A plan is a file too, so both lead to one node.
function belongings(row) {
  const list = [];
  if (row.plan_ref) list.push({ hub: `f:${row.plan_ref}`, type: 'plan' });
  if (row.file && row.file !== row.plan_ref) list.push({ hub: `f:${row.file}`, type: 'file' });
  if (row.session_id != null && row.session_id !== '') list.push({ hub: `s:${row.session_id}`, type: 'session' });
  return list;
}

// A hub with one memory shows no relation, so it is left out.
function hubsFor(rows) {
  const members = new Map();
  for (const row of rows) {
    for (const { hub } of belongings(row)) members.set(hub, (members.get(hub) ?? 0) + 1);
  }
  return new Set([...members].filter(([, count]) => count > 1).map(([hub]) => hub));
}

const clip = (text) => {
  const line = String(text ?? '').replace(/\s+/g, ' ').trim();
  return line.length > LABEL_CHARS ? `${line.slice(0, LABEL_CHARS)}…` : line;
};

/**
 * Memories and what ties them together, as at most `limit` nodes. Memories
 * waiting on the developer come first, then the highest scoring ones.
 */
export function buildGraph(memories, { sessions = [], now, limit = 150 } = {}) {
  const waiting = memories.filter((row) => stateOf(row) === 'waiting');
  const others = memories.filter((row) => stateOf(row) !== 'waiting');
  const ranked = [...topByScore(waiting, now, limit), ...topByScore(others, now, limit)];

  let count = Math.min(ranked.length, limit);
  let chosen = ranked.slice(0, count);
  let hubs = hubsFor(chosen);
  while (count > 0 && count + hubs.size > limit) {
    chosen = ranked.slice(0, --count);
    hubs = hubsFor(chosen);
  }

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
  const started = new Map(sessions.map((s) => [`s:${s.id}`, s.started_at]));
  const hubNodes = [...hubs].map((id) => {
    const value = id.slice(2);
    return id.startsWith('f:')
      ? { id, type: 'file', path: value, label: path.basename(value) }
      : { id, type: 'session', label: started.get(id) ?? value, ts: started.get(id) ?? null };
  });
  hubNodes.sort((a, b) => HUB_ORDER[a.type] - HUB_ORDER[b.type] || a.id.localeCompare(b.id));

  const shown = new Set(chosen.map((row) => row.id));
  const edges = [];
  for (const row of chosen) {
    const link = tie(row);
    if (link && shown.has(link.target)) edges.push({ source: `m:${link.source}`, target: `m:${link.target}`, type: link.type });
    for (const { hub, type } of belongings(row)) {
      if (hubs.has(hub)) edges.push({ source: `m:${row.id}`, target: hub, type });
    }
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

  const fit = (axis, size) => {
    const values = points.map((p) => p[axis]);
    const low = Math.min(...values);
    const span = Math.max(...values) - low;
    return (value) => (span ? Math.round((size * MARGIN + ((value - low) / span) * size * (1 - 2 * MARGIN)) * 10) / 10 : size / 2);
  };
  const fitX = fit('x', width);
  const fitY = fit('y', height);
  return nodes.map((node, i) => ({ ...node, x: fitX(points[i].x), y: fitY(points[i].y) }));
}
