// How much a memory deserves one of the few places in a session's index.
const KIND_WEIGHT = { instruction: 5, decision: 4, capture: 1 };
const IMPORTANCE_STEP = 1;
const OPEN_BONUS = 0.5;
const REPEAT_WEIGHT = 0.5;
const RECENCY_WEIGHT = 3;
const HALF_LIFE_DAYS = 14;
const DAY_MS = 86_400_000;

function recency(row, now) {
  // What the developer asked for stays asked for.
  if (row.kind === 'instruction') return RECENCY_WEIGHT;
  const written = Date.parse(row.ts);
  if (Number.isNaN(written)) return 0;
  const days = Math.max(0, now.getTime() - written) / DAY_MS;
  return RECENCY_WEIGHT * 0.5 ** (days / HALF_LIFE_DAYS);
}

export function score(row, now) {
  return (
    (KIND_WEIGHT[row.kind] ?? KIND_WEIGHT.capture) +
    ((row.importance ?? 2) - 2) * IMPORTANCE_STEP +
    (row.status === 'open' ? OPEN_BONUS : 0) +
    REPEAT_WEIGHT * (Math.log2(1 + (row.use_count ?? 0)) + Math.log2(row.seen_count || 1)) +
    recency(row, now)
  );
}

/** The score as people are shown it, to one decimal. */
export const shownScore = (row, now) => Math.round(score(row, now) * 10) / 10;

/** The `limit` highest-scoring rows, best first; the newer of two equals leads. */
export function topByScore(rows, now, limit) {
  return rows
    .map((row) => ({ row, value: score(row, now) }))
    .sort((a, b) => b.value - a.value || String(b.row.ts).localeCompare(String(a.row.ts)) || b.row.id - a.row.id)
    .slice(0, limit)
    .map(({ row }) => row);
}
