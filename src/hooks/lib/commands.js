import path from 'node:path';
import { glyphFor, plainLine, ellipsize } from './banner.js';

export const WORKER_PORT = 47475;
const BASE_URL = `http://127.0.0.1:${WORKER_PORT}`;
const REQUEST_TIMEOUT_MS = 3000;
const MEMORY_LIMIT = 20;
const LIST_WIDTH = 78;

export const HELP = `Loci commands (type one as your whole message — Claude never sees it)

  loci find <words>      search this project's memory, Thai or English
  loci memory            the ${MEMORY_LIMIT} newest memories
  loci show <id>         full text and details
  loci edit <id> <text>  replace the text
  loci rm <id> [<id>…]   delete memories of this project
  loci status            worker, pending events, missing keywords
  loci compress          turn pending events into memories now
  loci reindex           add search keywords to old memories (uses Claude quota)`;

const ID = '#?(\\d+)';
// Whole-message patterns. Anything that doesn't match exactly is an ordinary
// message, so "loci ทำงานยังไง" still reaches Claude.
const PATTERNS = [
  [/^loci(?: +help)?$/i, () => ({ name: 'help' })],
  [/^loci +find +(.+)$/i, (m) => ({ name: 'find', query: m[1] })],
  [/^loci +memory$/i, () => ({ name: 'memory' })],
  [new RegExp(`^loci +show +${ID}$`, 'i'), (m) => ({ name: 'show', id: Number(m[1]) })],
  [new RegExp(`^loci +edit +${ID} +(.+)$`, 'i'), (m) => ({ name: 'edit', id: Number(m[1]), text: m[2] })],
  [
    /^loci +rm((?: +#?\d+)+)$/i,
    (m) => ({ name: 'rm', ids: [...new Set(m[1].match(/\d+/g).map(Number))] }),
  ],
  [new RegExp(`^loci +forget +${ID}$`, 'i'), (m) => ({ name: 'forget', id: Number(m[1]) })],
  [/^loci +(status|compress|reindex)$/i, (m) => ({ name: m[1].toLowerCase() })],
];

/** The command a message is, or null if it should go to Claude. */
export function parseCommand(message) {
  if (typeof message !== 'string') return null;
  const line = message.trim();
  if (line.includes('\n')) return null;
  for (const [pattern, build] of PATTERNS) {
    const match = pattern.exec(line);
    if (match) return build(match);
  }
  return null;
}

async function readJson(res) {
  if (!res.ok) throw new Error(`worker answered ${res.status}`);
  try {
    return await res.json();
  } catch {
    return {};
  }
}

export async function getJson(url) {
  return readJson(await fetch(url, { signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) }));
}

export async function postJson(url, body) {
  return readJson(
    await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    })
  );
}

function day(ts, options = { month: 'short', day: 'numeric' }) {
  const date = new Date(ts);
  return Number.isNaN(date.getTime()) ? '' : date.toLocaleDateString('en-US', options);
}

/** Model-written text made safe for the terminal, line breaks kept. */
const printable = (text) => String(text ?? '').split('\n').map((l) => l.replace(/\p{Cc}/gu, ' ')).join('\n');

function listLine(o) {
  const file = plainLine(o.file);
  const label = file ? `${path.basename(file)} › ` : '';
  const prefix = `  ${`#${o.id}`.padEnd(5)} ${glyphFor(o)}  ${day(o.ts).padEnd(6)}  `;
  return prefix + ellipsize(label + plainLine(o.text), LIST_WIDTH - prefix.length);
}

const notFound = (id) => `#${id} not found in this project`;
const query = (params) => new URLSearchParams(params).toString();

const COMMANDS = {
  help: async () => HELP,

  async find({ query: q }, { get, projectSlug }) {
    const matches = await get(`${BASE_URL}/search?${query({ projectSlug: projectSlug(), q })}`);
    if (matches.length === 0) {
      return `No memory matches "${q}".\nTry fewer or other words (Thai or English), or loci reindex if old memories lack keywords.`;
    }
    return [...matches.map(listLine), `  → loci show ${matches[0].id}`].join('\n');
  },

  async memory(command, { get, projectSlug }) {
    const { observations = [] } = await get(`${BASE_URL}/context?${query({ projectSlug: projectSlug() })}`);
    if (observations.length === 0) return 'No memory for this project yet.';
    return [...observations.slice(0, MEMORY_LIMIT).map(listLine), '  → loci show <id> · loci find <words>'].join('\n');
  },

  async show({ id }, { get, projectSlug }) {
    const [o] = await get(`${BASE_URL}/observations?${query({ ids: id, projectSlug: projectSlug() })}`);
    if (!o) return notFound(id);
    const date = day(o.ts, { month: 'short', day: 'numeric', year: 'numeric' });
    return [
      `#${o.id}  ${glyphFor(o)}  ${[o.kind, o.status, date].filter(Boolean).join(' · ')}`,
      o.file && `file: ${plainLine(o.file)}`,
      '',
      printable(o.text),
      '',
      o.keywords && `keywords: ${plainLine(o.keywords)}`,
      `→ loci edit ${o.id} <text> · loci rm ${o.id}`,
    ]
      .filter((line) => line || line === '')
      .join('\n');
  },

  async edit({ id, text }, { post, projectSlug }) {
    const result = await post(`${BASE_URL}/observations/edit`, { id, projectSlug: projectSlug(), text });
    if (!result.updated) return notFound(id);
    return `Updated #${id}.\nPrevious text: ${printable(result.previous)}`;
  },

  async rm({ ids }, { get, post, projectSlug }) {
    const found = await get(`${BASE_URL}/observations?${query({ ids: ids.join(','), projectSlug: projectSlug() })}`);
    const lines = [];
    for (const id of ids) {
      const o = found.find((row) => row.id === id);
      const deleted = o && (await post(`${BASE_URL}/forget`, { id })).deleted !== false;
      lines.push(deleted ? `Deleted #${id}: ${printable(o.text)}` : notFound(id));
    }
    if (lines.some((line) => line.startsWith('Deleted'))) {
      lines.push('The captured tool data these were summarized from stays in the database.');
    }
    return lines.join('\n');
  },

  async forget({ id }, { post }) {
    const result = await post(`${BASE_URL}/forget`, { id });
    return result?.deleted === false ? `no observation #${id} — nothing deleted` : `forgot observation #${id}`;
  },

  async status(command, { get }) {
    const stats = await get(`${BASE_URL}/stats`);
    return [
      'worker: up',
      `last capture: ${stats.lastCaptureAt || '(none yet)'}`,
      `pending: ${stats.pending}`,
      stats.missingKeywords > 0 && `memories without search keywords: ${stats.missingKeywords} (loci reindex)`,
    ]
      .filter(Boolean)
      .join('\n');
  },

  async compress(command, { post, projectSlug }) {
    const slug = projectSlug();
    await post(`${BASE_URL}/compress`, { projectSlug: slug, background: true });
    return `compressing pending events for ${slug} in the background`;
  },

  async reindex(command, { post }) {
    const { pending } = await post(`${BASE_URL}/reindex`, {});
    if (pending === 0) return 'Every memory already has search keywords.';
    return `Adding search keywords to ${pending} memories in the background (uses your Claude quota).\nCheck progress with loci status.`;
  },
};

/**
 * Runs a parsed command against the worker and returns the text to show.
 * `deps`: get(url), post(url, body), projectSlug(). Never rejects.
 */
export async function runCommand(command, deps) {
  try {
    return await COMMANDS[command.name](command, deps);
  } catch (err) {
    if (command.name === 'status') {
      return 'worker: down (is it running? try opening a Claude Code session to start it)';
    }
    return `Could not reach the Loci worker: ${err && err.message ? err.message : err}`;
  }
}
