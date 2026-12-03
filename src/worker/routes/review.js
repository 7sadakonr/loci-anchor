import { scopeProjectId } from '../lib/project-scope.js';
import { httpError } from '../lib/http-error.js';
import { restore, resolve, dedupe, CHOICES } from '../lib/review.js';

function reply(res, result) {
  res.writeHead(200, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(result));
}

export function register(app) {
  app.post('/restore', (ctx, res) => {
    const { db, body } = ctx;
    reply(res, restore(db, scopeProjectId(db, body.projectSlug), Number(body.id)));
  });
  app.post('/resolve', (ctx, res) => {
    const { db, body } = ctx;
    const projectId = scopeProjectId(db, body.projectSlug);
    if (!CHOICES.includes(body.choice)) throw httpError(400, `choice must be one of ${CHOICES.join(', ')}`);
    reply(res, resolve(db, projectId, Number(body.id), body.choice));
  });
  app.post('/dedupe', (ctx, res) => {
    const { db, body } = ctx;
    reply(res, dedupe(db, scopeProjectId(db, body.projectSlug)));
  });
}
