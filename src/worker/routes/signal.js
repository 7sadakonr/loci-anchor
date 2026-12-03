import { recordSignal, purgeExpired } from '../learn.js';

export function register(app) {
  app.post('/signal', (ctx, res) => {
    purgeExpired(ctx.db);
    recordSignal(ctx.db, ctx.body);
    res.writeHead(204);
    res.end();
  });
}
