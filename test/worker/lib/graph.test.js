import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildGraph, layout, lineage } from '../../../src/worker/lib/graph.js';
import { stateOf } from '../../../src/worker/lib/memory-state.js';

const NOW = new Date('2026-12-03T00:00:00Z');
const memory = (id, over = {}) => ({
  id, ts: `2026-12-01T00:00:${String(id % 60).padStart(2, '0')}Z`, kind: 'capture', status: 'done',
  text: `memory ${id}`, file: null, plan_ref: null, session_id: null,
  superseded_by: null, superseded_reason: null, conflicts_with: null, ...over,
});
const replacedBy = (id) => ({ superseded_by: id, superseded_reason: 'replaced' });

// 1 -> 2 -> 3 replace one another, 4 repeats 3, 5 was turned down, 6 waits on 3.
const family = () => [
  memory(1, replacedBy(2)),
  memory(2, replacedBy(3)),
  memory(3),
  memory(4, { superseded_by: 3, superseded_reason: 'duplicate' }),
  memory(5, { superseded_by: 5, superseded_reason: 'rejected', conflicts_with: 3 }),
  memory(6, { kind: 'instruction', conflicts_with: 3 }),
  memory(7),
];

const edgesOf = (graph) => graph.edges.map((e) => `${e.source} ${e.type} ${e.target}`).sort();

test('stateOf names why a memory is or is not in use', () => {
  assert.deepStrictEqual(family().map(stateOf), ['replaced', 'replaced', 'active', 'duplicate', 'rejected', 'waiting', 'active']);
});

test('a memory is linked to what replaced it, repeats it or waits on it', () => {
  const graph = buildGraph(family(), { now: NOW });
  assert.deepStrictEqual(edgesOf(graph), ['m:1 replaced m:2', 'm:2 replaced m:3', 'm:4 duplicate m:3', 'm:6 conflict m:3']);
});

test('lineage follows a chain both ways, oldest first, and stops on a turned-down memory', () => {
  const ids = (id) => lineage(family(), id).map((r) => r.id);
  assert.deepStrictEqual(ids(1), [1, 2, 3, 4, 6]);
  assert.deepStrictEqual(ids(3), [1, 2, 3, 4, 6]);
  assert.deepStrictEqual(ids(5), [5]);
  assert.deepStrictEqual(ids(7), [7]);
  assert.deepStrictEqual(ids(99), []);
});

test('lineage survives a loop in the pointers', () => {
  const rows = [memory(1, replacedBy(2)), memory(2, replacedBy(1))];
  assert.deepStrictEqual(lineage(rows, 1).map((r) => r.id), [1, 2]);
});

test('only files become hubs, and only where memories share them', () => {
  const rows = [
    memory(1, { file: '/p/src/a.js', session_id: 's1' }),
    memory(2, { file: '/p/src/a.js', session_id: 's1', plan_ref: '/p/plan.md' }),
    memory(3, { file: '/p/only.js', session_id: 's1', plan_ref: '/p/plan.md' }),
  ];
  const graph = buildGraph(rows, { now: NOW });
  assert.deepStrictEqual(graph.nodes.filter((n) => n.type !== 'memory').map((n) => [n.id, n.type, n.label]), [['f:/p/src/a.js', 'file', 'a.js']]);
  assert.deepStrictEqual(edgesOf(graph), ['m:1 file f:/p/src/a.js', 'm:2 file f:/p/src/a.js']);
});

test('the graph holds thirty points, keeps what waits and what it disputes, and leaves no edge dangling', () => {
  const rows = Array.from({ length: 400 }, (_, i) =>
    memory(i + 1, { file: `/p/f${i % 6}.js`, ...(i % 7 === 1 && replacedBy(i + 2)) }));
  rows.push(memory(500, { ts: '2020-01-01T00:00:00Z', kind: 'instruction', conflicts_with: 501 }));
  rows.push(memory(501, { ts: '2020-01-01T00:00:00Z', kind: 'instruction' }));
  const graph = buildGraph(rows, { now: NOW });
  assert.ok(graph.nodes.length <= 30, String(graph.nodes.length));
  assert.ok(graph.nodes.length >= 27, String(graph.nodes.length));
  assert.ok(edgesOf(graph).includes('m:500 conflict m:501'));
  const ids = new Set(graph.nodes.map((n) => n.id));
  assert.ok(graph.edges.every((e) => ids.has(e.source) && ids.has(e.target)));
  assert.strictEqual(graph.total, 402);
  assert.strictEqual(graph.shown, graph.nodes.filter((n) => n.type === 'memory').length);
  assert.strictEqual(graph.truncated, true);
});

test('a memory tied to nothing is left off the graph', () => {
  const graph = buildGraph(family(), { now: NOW });
  assert.deepStrictEqual(graph.nodes.map((n) => n.id).sort(), ['m:1', 'm:2', 'm:3', 'm:4', 'm:6']);
  assert.deepStrictEqual([graph.total, graph.shown, graph.truncated], [7, 5, true]);
  assert.deepStrictEqual(buildGraph([memory(1), memory(2, { file: '/p/a.js' })], { now: NOW }).nodes, []);
  assert.deepStrictEqual(buildGraph([], { now: NOW }), { nodes: [], edges: [], total: 0, shown: 0, truncated: false });
});

test('no point is left alone when only part of a project fits', () => {
  const rows = Array.from({ length: 200 }, (_, i) => memory(i + 1, { file: `/p/f${Math.floor(i / 2)}.js` }));
  const graph = buildGraph(rows, { now: NOW });
  const tied = new Set(graph.edges.flatMap((e) => [e.source, e.target]));
  assert.ok(graph.nodes.every((n) => tied.has(n.id)), 'every point has a line');
  assert.ok(graph.nodes.length >= 27 && graph.nodes.length <= 30, String(graph.nodes.length));
});

test('layout is repeatable, stays inside the frame and pulls linked nodes together', () => {
  const nodes = Array.from({ length: 30 }, (_, i) => ({ id: `m:${i}` }));
  const edges = [];
  for (let i = 1; i < 10; i++) edges.push({ source: 'm:0', target: `m:${i}` });
  const placed = layout(nodes, edges, { width: 1000, height: 700 });
  assert.deepStrictEqual(placed, layout(nodes, edges, { width: 1000, height: 700 }));
  assert.ok(placed.every((n) => n.x >= 0 && n.x <= 1000 && n.y >= 0 && n.y <= 700));
  assert.strictEqual(new Set(placed.map((n) => `${n.x},${n.y}`)).size, 30);
  const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
  const mean = (list) => list.reduce((s, v) => s + v, 0) / list.length;
  const linked = mean(edges.map((e, i) => distance(placed[0], placed[i + 1])));
  const unlinked = mean(placed.slice(10).map((n) => distance(placed[0], n)));
  assert.ok(linked < unlinked, `${linked} vs ${unlinked}`);
  assert.ok(!('x' in nodes[0]), 'input is not modified');
});

test('a handful of points stays together in the middle instead of filling the frame', () => {
  const nodes = [{ id: 'a' }, { id: 'b' }, { id: 'f' }];
  const edges = [{ source: 'a', target: 'f' }, { source: 'b', target: 'f' }];
  const placed = layout(nodes, edges, { width: 1000, height: 700 });
  assert.ok(placed.every((n) => n.x >= 300 && n.x <= 700 && n.y >= 210 && n.y <= 490), JSON.stringify(placed));
  assert.strictEqual(new Set(placed.map((n) => `${n.x},${n.y}`)).size, 3);
});

test('layout handles one node and none', () => {
  assert.deepStrictEqual(layout([], [], { width: 100, height: 100 }), []);
  assert.deepStrictEqual(layout([{ id: 'a' }], [], { width: 100, height: 100 }), [{ id: 'a', x: 50, y: 50 }]);
});
