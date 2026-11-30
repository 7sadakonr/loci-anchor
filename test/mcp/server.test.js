import test from 'node:test';
import assert from 'node:assert/strict';
import { callTool, toolList } from '../../src/mcp/server.js';

test('loci_search tool calls the /search route and returns its JSON', async () => {
  const result = await callTool(
    'loci_search',
    { query: 'auth', projectSlug: 'demo' },
    { get: async (url) => {
      assert.ok(url.includes('/search'));
      assert.ok(url.includes('q=auth'));
      assert.ok(url.includes('projectSlug=demo'));
      return [{ id: 1, file: 'a', text: 'auth stuff' }];
    } }
  );
  assert.strictEqual(result[0].id, 1);
});

test('loci_search tool defaults projectSlug to the cwd-resolved slug when the caller omits it', async () => {
  const result = await callTool(
    'loci_search',
    { query: 'auth' },
    {
      get: async (url) => {
        assert.ok(url.includes('projectSlug=from-cwd'));
        return [{ id: 1 }];
      },
      resolveProjectSlug: () => ({ slug: 'from-cwd' }),
    }
  );
  assert.strictEqual(result[0].id, 1);
});

test('loci_timeline tool calls the /timeline route and returns its JSON', async () => {
  const result = await callTool(
    'loci_timeline',
    { id: 42 },
    { get: async (url) => {
      assert.ok(url.includes('/timeline?id=42'));
      return [{ id: 42, text: 'x' }];
    } }
  );
  assert.strictEqual(result[0].id, 42);
});

test('loci_get_observations tool calls the /observations route and returns its JSON', async () => {
  const result = await callTool(
    'loci_get_observations',
    { ids: [1, 2, 3] },
    { get: async (url) => {
      assert.ok(url.includes('/observations?ids=1,2,3'));
      return [{ id: 1 }, { id: 2 }, { id: 3 }];
    } }
  );
  assert.strictEqual(result.length, 3);
});

test('callTool rejects an unknown tool name', async () => {
  await assert.rejects(() => callTool('nope', {}, { get: async () => [] }));
});

test('loci_search tells the model to search in Thai and English', () => {
  assert.match(toolList().find((t) => t.name === 'loci_search').description, /Thai and English/);
});
