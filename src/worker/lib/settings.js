// What can be set from the web page and is kept with the memories.
const DEFAULT_MODEL = 'haiku';
// The choice ends up on the `claude -p` command line, so only these are taken.
export const MODELS = [DEFAULT_MODEL, 'sonnet'];

export function chosenModel(db) {
  const value = db.prepare("SELECT value FROM meta WHERE key='model'").get()?.value;
  return MODELS.includes(value) ? value : DEFAULT_MODEL;
}

export function chooseModel(db, model) {
  if (!MODELS.includes(model)) return false;
  db.prepare("INSERT INTO meta (key, value) VALUES ('model', ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(model);
  return true;
}
