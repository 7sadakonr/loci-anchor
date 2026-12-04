// What the viewer's overview and timeline show, worked out from one project's
// memories.
import { stateOf } from './memory-state.js';
import { lineages } from './graph.js';
import { shownScore } from './score.js';

const DAYS = 30;
const DAY_MS = 86_400_000;
const MINUTE_MS = 60_000;

const count = (keys) => {
  const totals = new Map();
  for (const key of keys) totals.set(key, (totals.get(key) ?? 0) + 1);
  return totals;
};

// The calendar day at `offset` minutes east of UTC.
const dayAt = (ms, offset) => new Date(ms + offset * MINUTE_MS).toISOString().slice(0, 10);

/** Memories written on each of the last 30 days where the reader is, oldest day first. */
function dailyActivity(memories, now, offset) {
  const written = count(
    memories.map((row) => Date.parse(row.ts)).filter((ms) => !Number.isNaN(ms)).map((ms) => dayAt(ms, offset))
  );
  return Array.from({ length: DAYS }, (_, i) => {
    const day = dayAt(now.getTime() - (DAYS - 1 - i) * DAY_MS, offset);
    return { day, count: written.get(day) ?? 0 };
  });
}

export function overview(memories, { now, offset }) {
  return {
    total: memories.length,
    active: memories.filter((row) => stateOf(row) === 'active').length,
    days: dailyActivity(memories, now, offset),
  };
}

/**
 * Memories grouped by the session that wrote them, the most recently active
 * session first and each session in the order it happened. A session that left
 * only a summary is listed too. A memory that replaced another, repeats one or
 * disputes one carries that chain.
 */
export function timeline(memories, sessions, { now, limit }) {
  const chainOf = lineages(memories);
  const known = new Map(sessions.map((s) => [String(s.id), s]));
  const groups = new Map();
  const oldestFirst = [...memories].sort((a, b) => String(a.ts).localeCompare(String(b.ts)) || a.id - b.id);
  for (const row of oldestFirst) {
    const id = row.session_id == null || row.session_id === '' ? null : String(row.session_id);
    if (!groups.has(id)) groups.set(id, []);
    groups.get(id).push(row);
  }
  const rounds = [...groups].map(([id, rows]) => ({ id, rows, latest: String(rows[rows.length - 1].ts) }));
  for (const [id, session] of known) {
    const latest = session.ended_at ?? session.started_at;
    if (!groups.has(id) && latest && session.summary?.trim()) rounds.push({ id, rows: [], latest: String(latest) });
  }
  const newestFirst = rounds.sort((a, b) => b.latest.localeCompare(a.latest));

  const brief = (row) => ({ id: row.id, ts: row.ts, kind: row.kind, state: stateOf(row), text: row.text });
  const describe = (row) => {
    const chain = chainOf(row.id);
    return {
      ...brief(row),
      file: row.file,
      status: row.status,
      score: shownScore(row, now),
      ...(chain.length > 1 && { chain: chain.map(brief) }),
    };
  };
  return {
    sessions: newestFirst.slice(0, limit).map(({ id, rows, latest }) => ({
      id,
      started_at: known.get(id)?.started_at ?? null,
      ended_at: known.get(id)?.ended_at ?? null,
      summary: known.get(id)?.summary?.trim() ? known.get(id).summary : null,
      latest,
      memories: rows.map(describe),
    })),
    more: newestFirst.length > limit,
  };
}
