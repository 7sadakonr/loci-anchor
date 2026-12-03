import crypto from 'node:crypto';

export function tokensMatch(expected, given) {
  if (typeof expected !== 'string' || !expected || typeof given !== 'string') return false;
  const a = Buffer.from(expected);
  const b = Buffer.from(given);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

// The worker has no login, so a web page that rebinds its own domain to
// 127.0.0.1 must not reach it: only a Host that names the loopback address does.
export function isLoopbackHost(host) {
  return /^(127\.0\.0\.1|localhost):\d+$/i.test(host || '');
}

// What a caller without the token may reach: the health check, the viewer's own
// files (they hold no data), and the exchange of a one-time ticket.
export function isPublicRequest(method, pathname) {
  if (method === 'GET') return pathname === '/health' || pathname === '/' || pathname.startsWith('/ui/');
  return method === 'POST' && pathname === '/ui/session';
}
