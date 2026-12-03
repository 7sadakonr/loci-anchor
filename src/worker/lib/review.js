// What the developer may do about memories that are out of use or waiting, and
// the pass that sets aside repeats already stored. Nothing here deletes: every
// change can be undone with restore.
import { ACTIVE } from './supersede.js';
import { sameMemory, sameText } from './similarity.js';

function transaction(db, work) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = work();
    db.exec('COMMIT');
    return result;
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

const find = (db, projectId, id) => db.prepare('SELECT * FROM observations WHERE id=? AND project_id=?').get(id, projectId);

const setAside = (db, id, by, reason) =>
  db.prepare('UPDATE observations SET superseded_by=?, superseded_reason=?, conflicts_with=NULL WHERE id=?').run(by, reason, id);

const rewait = (db, from, to) => db.prepare('UPDATE observations SET conflicts_with=? WHERE conflicts_with=?').run(to, from);

/** Puts a set-aside memory back in use. */
export function restore(db, projectId, id) {
  return transaction(db, () => {
    const row = find(db, projectId, id);
    if (!row) return { restored: false, problem: 'not-found' };
    if (row.conflicts_with) return { restored: false, problem: 'waiting' };
    if (!row.superseded_by) return { restored: false, problem: 'in-use' };
    db.prepare('UPDATE observations SET superseded_by=NULL, superseded_reason=NULL WHERE id=?').run(row.id);
    return { restored: true, text: row.text };
  });
}

export const CHOICES = ['new', 'old', 'both'];

/** Settles an instruction waiting on an older one: `choice` is which to follow. */
export function resolve(db, projectId, id, choice) {
  return transaction(db, () => {
    const row = find(db, projectId, id);
    if (!row) return { resolved: false, problem: 'not-found' };
    if (!row.conflicts_with) return { resolved: false, problem: 'not-waiting' };
    const other = find(db, projectId, row.conflicts_with);
    if (choice === 'old') {
      // It points at itself, so forgetting the one kept does not bring it back.
      setAside(db, row.id, row.id, 'rejected');
    } else {
      db.prepare('UPDATE observations SET conflicts_with=NULL WHERE id=?').run(row.id);
      if (choice === 'new' && other && !other.superseded_by) {
        setAside(db, other.id, row.id, 'replaced');
        rewait(db, other.id, row.id);
      }
    }
    return { resolved: true, text: row.text, otherId: row.conflicts_with, otherText: other?.text ?? '' };
  });
}

/**
 * Sets aside every memory in use that a newer one in the project already says.
 * Each is compared only with those kept, so a chain of small differences never
 * ties two unlike memories together.
 */
export function dedupe(db, projectId) {
  return transaction(db, () => {
    const rows = db.prepare(`SELECT * FROM observations WHERE project_id=? AND ${ACTIVE} ORDER BY ts DESC, id DESC`).all(projectId);
    const groups = new Map(); // kind and file -> the rows kept so far
    const pairs = [];
    for (const row of rows) {
      const key = JSON.stringify([row.kind, row.file || null]);
      if (!groups.has(key)) groups.set(key, []);
      const kept = groups.get(key);
      // Instructions that nearly match may say opposite things.
      const twin = kept.find((other) => (row.kind === 'instruction' ? sameText(row, other) : sameMemory(row, other)));
      if (!twin) {
        kept.push(row);
        continue;
      }
      setAside(db, row.id, twin.id, 'duplicate');
      rewait(db, row.id, twin.id);
      pairs.push({ id: row.id, kept: twin.id, text: row.text });
    }
    return { pairs };
  });
}
