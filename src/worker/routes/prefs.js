import { isLearningOn, setLearning, listPreferences } from '../learn.js';
import { withToken } from '../lib/auth.js';

const MAX_CHARS = 500;
const clean = (text) => (typeof text === 'string' ? text.replace(/\s+/g, ' ').trim().slice(0, MAX_CHARS) : '');

function send(res, body) {
  res.writeHead(200, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(body));
}

const find = (db, id) => db.prepare('SELECT * FROM preferences WHERE id=?').get(Number(id));

export function register(app) {
  const get = (path, handler) => app.get(path, withToken(handler));
  const post = (path, handler) => app.post(path, withToken(handler));

  get('/prefs', ({ db }, res) => send(res, { learning: isLearningOn(db), preferences: listPreferences(db) }));

  // A habit the person writes themselves needs no further approval.
  post('/prefs/add', ({ db, body }, res) => {
    const text = clean(body.text);
    if (!text) return send(res, {});
    const now = new Date().toISOString();
    const { lastInsertRowid } = db
      .prepare("INSERT INTO preferences (text, status, first_seen, last_seen) VALUES (?, 'approved', ?, ?)")
      .run(text, now, now);
    send(res, { id: Number(lastInsertRowid) });
  });

  post('/prefs/edit', ({ db, body }, res) => {
    const row = find(db, body.id);
    const text = clean(body.text);
    if (!row || !text) return send(res, { updated: false });
    db.prepare('UPDATE preferences SET text=? WHERE id=?').run(text, row.id);
    send(res, { updated: true, previous: row.text });
  });

  post('/prefs/decide', ({ db, body }, res) => {
    const row = find(db, body.id);
    if (!row || !['approved', 'rejected'].includes(body.status)) return send(res, { updated: false });
    db.prepare('UPDATE preferences SET status=? WHERE id=?').run(body.status, row.id);
    send(res, { updated: true, text: row.text });
  });

  post('/prefs/remove', ({ db, body }, res) => {
    const row = find(db, body.id);
    if (!row) return send(res, { deleted: false });
    db.prepare('DELETE FROM preference_evidence WHERE preference_id=?').run(row.id);
    db.prepare('DELETE FROM preferences WHERE id=?').run(row.id);
    send(res, { deleted: true, previous: row.text });
  });

  post('/learning', ({ db, body }, res) => {
    setLearning(db, body.on === true);
    send(res, { learning: body.on === true });
  });
}
