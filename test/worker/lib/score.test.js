import test from 'node:test';
import assert from 'node:assert/strict';
import { score, topByScore } from '../../../src/worker/lib/score.js';

const now = new Date('2026-12-01T00:00:00Z');
const daysAgo = (days) => new Date(now.getTime() - days * 86_400_000).toISOString();
const memory = (over = {}) => ({
  id: 1, ts: daysAgo(0), kind: 'capture', status: 'resolved', importance: 2, seen_count: 1, use_count: 0, ...over,
});
const beats = (a, b) => assert.ok(score(memory(a), now) > score(memory(b), now), `${JSON.stringify(a)} over ${JSON.stringify(b)}`);

test('a decision, a higher importance, an open item, a memory read back or seen again all count for more', () => {
  beats({ kind: 'decision' }, {});
  beats({ importance: 3 }, {});
  beats({}, { importance: 1 });
  beats({ status: 'open' }, {});
  beats({ use_count: 3 }, {});
  beats({ seen_count: 3 }, {});
});

test('a memory loses weight as it ages, except a standing instruction', () => {
  beats({ ts: daysAgo(1) }, { ts: daysAgo(30) });
  assert.strictEqual(
    score(memory({ kind: 'instruction', ts: daysAgo(400) }), now),
    score(memory({ kind: 'instruction' }), now)
  );
});

test('an important decision from two months ago still outranks routine work from today', () => {
  beats({ kind: 'decision', importance: 3, ts: daysAgo(60) }, { status: 'open' });
});

test('rows written before these columns existed, or with an unreadable time, still get a score', () => {
  assert.ok(Number.isFinite(score({ kind: 'capture', ts: 'yesterday' }, now)));
  assert.ok(Number.isFinite(score({}, now)));
});

test('topByScore keeps the best, newest first among equals, and leaves its input alone', () => {
  const rows = [
    memory({ id: 1, ts: daysAgo(0), importance: 1 }),
    memory({ id: 2, kind: 'decision' }),
    memory({ id: 3 }),
    memory({ id: 4 }),
  ];
  assert.deepStrictEqual(topByScore(rows, now, 3).map((r) => r.id), [2, 4, 3]);
  assert.deepStrictEqual(rows.map((r) => r.id), [1, 2, 3, 4]);
});
