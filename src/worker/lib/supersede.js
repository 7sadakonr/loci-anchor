/**
 * SQL condition for a memory still in use: not replaced by another, and not an
 * instruction waiting for the developer to settle a conflict.
 */
export const ACTIVE = 'superseded_by IS NULL AND conflicts_with IS NULL';

/**
 * SQL condition for an instruction waiting on the developer. One they turned
 * down keeps what it conflicted with, so restoring it asks again.
 */
export const WAITING = 'superseded_by IS NULL AND conflicts_with IS NOT NULL';

/**
 * Unties the memories pointing at `gone`, which is about to be deleted: what it
 * replaced goes to whatever replaced it (usually nothing, so it returns), and
 * an instruction waiting on it no longer has anything to wait for. SQLite may
 * give a deleted id out again, so no pointer to it can stay.
 */
export function releaseReferences(db, gone) {
  // A memory the developer turned down points at itself; that goes with it.
  const heir = gone.superseded_by === gone.id ? null : gone.superseded_by;
  db.prepare(
    `UPDATE observations SET superseded_by=?,
       superseded_reason=CASE WHEN ? IS NULL THEN NULL ELSE superseded_reason END
     WHERE superseded_by=?`
  ).run(heir, heir, gone.id);
  db.prepare('UPDATE observations SET conflicts_with=NULL WHERE conflicts_with=?').run(gone.id);
}
