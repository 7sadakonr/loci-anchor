import { TOKEN_HEADER } from '../../hooks/lib/token.js';

/**
 * Wraps a route so only callers holding the worker's token reach it. A worker
 * without a token refuses everyone.
 */
export function withToken(handler) {
  return (ctx, res) => {
    if (ctx.token && ctx.headers?.[TOKEN_HEADER] === ctx.token) return handler(ctx, res);
    res.writeHead(403, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'missing or wrong token' }));
  };
}
