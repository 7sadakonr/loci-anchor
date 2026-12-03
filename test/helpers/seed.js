const DEFAULTS = { session_id: 's1', file: null, kind: 'capture', status: 'open', source: 'direct', plan_ref: null };

function projectId(db, slug) {
  db.prepare('INSERT OR IGNORE INTO projects (slug) VALUES (?)').run(slug);
  return db.prepare('SELECT id FROM projects WHERE slug=?').get(slug).id;
}

let tick = 0;

/** Inserts one observation, each newer than the last, and returns its id. */
export function seed(db, { slug = 'demo', ...columns }) {
  const values = {
    ...DEFAULTS,
    ts: new Date(Date.UTC(2026, 10, 28, 9, 0, tick++)).toISOString(),
    ...columns,
    project_id: projectId(db, slug),
  };
  const names = Object.keys(values);
  const { lastInsertRowid } = db
    .prepare(`INSERT INTO observations (${names.join(', ')}) VALUES (${names.map(() => '?').join(', ')})`)
    .run(...names.map((name) => values[name]));
  return Number(lastInsertRowid);
}

export const row = (db, id) => db.prepare('SELECT * FROM observations WHERE id=?').get(id);
