/**
 * Why a memory is or is not in use: 'active', 'waiting' (an instruction the
 * developer has to settle), 'replaced', 'duplicate' or 'rejected'. Agrees with
 * the SQL conditions in supersede.js.
 */
export function stateOf(row) {
  if (row.superseded_by != null) return row.superseded_reason || 'replaced';
  return row.conflicts_with != null ? 'waiting' : 'active';
}
