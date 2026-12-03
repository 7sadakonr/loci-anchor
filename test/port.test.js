import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import { DEFAULT_PORT, resolvePort } from '../src/port.js';

test('the port is 47475 unless LOCI_PORT names another valid one', () => {
  assert.strictEqual(DEFAULT_PORT, 47475);
  assert.strictEqual(resolvePort({}), DEFAULT_PORT);
  assert.strictEqual(resolvePort({ LOCI_PORT: '47999' }), 47999);
  for (const bad of ['', 'abc', '0', '65536', '47.5', '-1', ' ']) {
    assert.strictEqual(resolvePort({ LOCI_PORT: bad }), DEFAULT_PORT, `LOCI_PORT=${JSON.stringify(bad)}`);
  }
});

test('every client follows LOCI_PORT', () => {
  const url = (file) => new URL(`../src/${file}`, import.meta.url).href;
  const script = `
    const { SIGNAL_URL } = await import(${JSON.stringify(url('hooks/lib/send-signal.js'))});
    const { toolList, callTool } = await import(${JSON.stringify(url('mcp/server.js'))});
    let asked;
    await callTool('loci_timeline', { id: 1 }, { get: async (u) => { asked = u; return []; } });
    console.log(JSON.stringify([SIGNAL_URL, asked]));
  `;
  const out = execFileSync(process.execPath, ['--input-type=module', '-e', script], {
    env: { ...process.env, LOCI_PORT: '47999' },
  });
  for (const address of JSON.parse(out)) assert.ok(address.startsWith('http://127.0.0.1:47999/'), address);
});

test('no source file hard-codes the port outside src/port.js', () => {
  const root = new URL('../src/', import.meta.url);
  const offenders = fs
    .readdirSync(root, { recursive: true })
    .filter((name) => name.endsWith('.js') && name !== 'port.js')
    .filter((name) => fs.readFileSync(new URL(name, root), 'utf8').includes(String(DEFAULT_PORT)));
  assert.deepStrictEqual(offenders, []);
});
