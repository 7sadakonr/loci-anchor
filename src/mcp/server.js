import readline from 'node:readline';
import { WORKER_PORT } from '../port.js';
import { tokenHeaders } from '../hooks/lib/token.js';
import { isMainModule } from '../hooks/lib/is-main-module.js';
import { VERSION } from '../version.js';
import { resolveProjectSlug as defaultResolveProjectSlug } from '../hooks/lib/project.js';

async function defaultGet(url) {
  const res = await fetch(url, { headers: tokenHeaders() });
  if (!res.ok) throw new Error(`worker answered ${res.status}`);
  return res.json();
}

const TOOLS = {
  loci_search: {
    description: 'Search this project\'s captured memory by keyword. Memories are written in the language the developer writes in and tagged with Thai and English keywords, but older ones have no tags: put both Thai and English words in one query when the question is in Thai or a search finds little. Returns up to 10 matches, best first — call loci_timeline or loci_get_observations on an id for more detail.',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Keywords to search for' },
        projectSlug: { type: 'string', description: 'Project slug to search within (defaults to the current project)' },
      },
      required: ['query'],
    },
    buildUrl: (args) =>
      `http://127.0.0.1:${WORKER_PORT}/search?projectSlug=${encodeURIComponent(args.projectSlug)}&q=${encodeURIComponent(args.query)}`,
  },
  loci_timeline: {
    description: 'Get an observation and its immediate neighbors in time, given an id from loci_search.',
    inputSchema: {
      type: 'object',
      properties: { id: { type: 'number', description: 'Observation id from loci_search' } },
      required: ['id'],
    },
    buildUrl: (args) => `http://127.0.0.1:${WORKER_PORT}/timeline?id=${encodeURIComponent(args.id)}`,
  },
  loci_get_observations: {
    description: 'Fetch the full text of specific observations by id.',
    inputSchema: {
      type: 'object',
      properties: { ids: { type: 'array', items: { type: 'number' }, description: 'Observation ids' } },
      required: ['ids'],
    },
    buildUrl: (args) => `http://127.0.0.1:${WORKER_PORT}/observations?ids=${args.ids.join(',')}`,
  },
};

/**
 * Thin, testable core shared by the real stdio MCP server below: resolves
 * a tool name + args to the matching worker HTTP route and returns its
 * parsed JSON directly (callers wrap it in the MCP content envelope).
 */
export async function callTool(name, args, deps = {}) {
  const get = deps.get || defaultGet;
  const resolveProjectSlug = deps.resolveProjectSlug || defaultResolveProjectSlug;
  const tool = TOOLS[name];
  if (!tool) throw new Error(`unknown tool: ${name}`);

  let resolvedArgs = args;
  if (name === 'loci_search' && !args.projectSlug) {
    resolvedArgs = { ...args, projectSlug: resolveProjectSlug(process.cwd()).slug };
  }

  const result = await get(tool.buildUrl(resolvedArgs));
  if (name === 'loci_search' || !Array.isArray(result)) return result;
  // Whole rows carry keywords and internal ids the model has no use for.
  return result.map(({ id, ts, file, kind, status, text }) => ({ id, ts, file, kind, status, text }));
}

export function toolList() {
  return Object.entries(TOOLS).map(([name, t]) => ({
    name,
    description: t.description,
    inputSchema: t.inputSchema,
  }));
}

async function handleRequest(req) {
  const { id, method, params } = req;
  try {
    if (method === 'initialize') {
      return {
        jsonrpc: '2.0',
        id,
        result: {
          protocolVersion: '2024-11-05',
          serverInfo: { name: 'loci-anchor', version: VERSION },
          capabilities: { tools: {} },
        },
      };
    }
    if (method === 'tools/list') {
      return { jsonrpc: '2.0', id, result: { tools: toolList() } };
    }
    if (method === 'tools/call') {
      const result = await callTool(params.name, params.arguments || {});
      return {
        jsonrpc: '2.0',
        id,
        result: { content: [{ type: 'text', text: JSON.stringify(result) }] },
      };
    }
    return { jsonrpc: '2.0', id, error: { code: -32601, message: `method not found: ${method}` } };
  } catch (err) {
    return { jsonrpc: '2.0', id, error: { code: -32000, message: err.message } };
  }
}

/** Runs the stdio MCP server loop: one JSON-RPC request per line in, one per line out. */
export function startMcpServer() {
  const rl = readline.createInterface({ input: process.stdin, terminal: false });
  rl.on('line', async (line) => {
    if (!line.trim()) return;
    let req;
    try {
      req = JSON.parse(line);
    } catch {
      return;
    }
    const response = await handleRequest(req);
    process.stdout.write(`${JSON.stringify(response)}\n`);
  });
}

const isMain = isMainModule(import.meta.url);
if (isMain) startMcpServer();
