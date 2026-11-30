import { recordSignal, purgeExpired } from '../learn.js';
import { withToken } from '../lib/auth.js';

export function register(app) {
  app.post(
    '/signal',
    withToken((ctx, res) => {
      purgeExpired(ctx.db);
      recordSignal(ctx.db, ctx.body);
      res.writeHead(204);
      res.end();
    })
  );
}
