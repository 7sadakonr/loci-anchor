import { chosenModel, chooseModel } from '../lib/settings.js';
import { sendJson } from './ui.js';

export function register(app) {
  app.get('/settings', ({ db, env = process.env }, res) =>
    sendJson(res, { model: chosenModel(db), fixedBy: env.LOCI_MODEL || null }));

  app.post('/settings', ({ db, body }, res) => {
    const saved = chooseModel(db, body.model);
    sendJson(res, { saved, model: chosenModel(db) });
  });
}
