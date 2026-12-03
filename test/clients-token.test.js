import { test } from 'node:test';
import assert from 'node:assert';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { VERSION } from '../src/version.js';

// Every client runs for real, in a fresh HOME that has no token yet, against a
// stand-in worker that records what it receives.
const SRC = fileURLToPath(new URL('../src/', import.meta.url));

async function fakeWorker(t) {
  const seen = [];
  const server = http.createServer((req, res) => {
    req.resume();
    req.on('end', () => {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      if (req.url === '/health') return res.end(JSON.stringify({ ok: true, version: VERSION, pid: process.pid }));
      seen.push({ path: req.url.split('?')[0], token: req.headers['x-loci-token'] });
      res.end('[]');
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => server.close());
  return { seen, port: server.address().port };
}

function run(script, stdin, { home, port }) {
  const env = { ...process.env, HOME: home, USERPROFILE: home, LOCI_PORT: String(port) };
  delete env.LOCI_INTERNAL;
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [path.join(SRC, script)], { env, cwd: home, stdio: ['pipe', 'pipe', 'inherit'] });
    child.stdout.resume();
    child.on('error', reject);
    child.on('close', resolve);
    child.stdin.end(`${stdin}\n`);
  });
}

const cases = [
  ['hooks/session-start.js', { model: 'm' }, ['/signal', '/context']],
  ['hooks/user-prompt-submit.js', { prompt: 'please always run the tests first' }, ['/session/open', '/signal', '/ingest']],
  ['hooks/user-prompt-submit.js', { prompt: 'loci status' }, ['/stats']],
  ['hooks/post-tool-use.js', { tool_name: 'Bash', tool_input: { command: 'ls' } }, ['/ingest']],
  ['hooks/stop.js', {}, ['/session/summarize']],
  ['hooks/session-end.js', {}, ['/session/close']],
  ['hooks/model-switch.js', { from_model: 'a', to_model: 'b', source: 's' }, ['/signal']],
];

for (const [script, input, expected] of cases) {
  test(`${script} sends the token on ${expected.join(', ')}`, async (t) => {
    const worker = await fakeWorker(t);
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'loci-client-'));
    t.after(() => fs.rmSync(home, { recursive: true, force: true }));
    await run(script, JSON.stringify({ session_id: 's1', cwd: home, ...input }), { home, port: worker.port });
    const token = fs.readFileSync(path.join(home, '.loci', 'token'), 'utf8');
    assert.match(token, /^[0-9a-f]{64}$/);
    assert.deepStrictEqual(worker.seen.map((r) => r.path), expected);
    for (const r of worker.seen) assert.strictEqual(r.token, token, r.path);
  });
}

test('the MCP server sends the token', async (t) => {
  const worker = await fakeWorker(t);
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'loci-client-'));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const call = { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'loci_search', arguments: { query: 'abc' } } };
  await run('mcp/server.js', JSON.stringify(call), { home, port: worker.port });
  assert.strictEqual(worker.seen[0].token, fs.readFileSync(path.join(home, '.loci', 'token'), 'utf8'));
});
