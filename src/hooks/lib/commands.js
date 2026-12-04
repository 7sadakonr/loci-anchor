import path from 'node:path';
import { spawn } from 'node:child_process';
import { glyphFor, plainLine, ellipsize } from './banner.js';
import { tokenHeaders } from './token.js';
import { BASE_URL } from '../../port.js';

const REQUEST_TIMEOUT_MS = 3000;
const MEMORY_LIMIT = 20;
const LIST_WIDTH = 78;

export const HELP = `Loci commands — pick one from the / menu; these also run while Claude is working
Without the slash (loci find login) they work too, typed as your whole message.

  /loci-find <words>     search this project's memory, Thai or English
  /loci-memory           the ${MEMORY_LIMIT} newest memories
  /loci-show <id>        full text and details
  /loci-edit <id> <text> replace the text
  /loci-rm <id> [<id>…]  delete memories of this project, or habits (p3)
  /loci-restore <id>     put a replaced or repeated memory back in use
  /loci-resolve <id> new|old|both
                         settle an instruction waiting on an older one
  /loci-dedupe           set aside memories a newer one already says
  /loci-status           worker, pending events, waiting decisions
  /loci-compress         turn pending events into memories now
  /loci-reindex          add search keywords to old memories (uses Claude quota)
  /loci-ui               web page of what Loci remembers, opened on this project
  /loci-help             this list

Habits (how Claude should behave), shared by all projects; show, edit and rm take p ids

  /loci-prefs            all habits and their status
  /loci-add <text>       add a habit yourself
  /loci-ok <p…>          approve: Claude is told about it from the next session
  /loci-no <p…>          reject, and don't propose it again
  /loci-learn on|off     learn from your messages (off by default)`;

// The verbs offered in the slash menu (registered by hooks/register.tsx), with
// the arguments each expects.
export const ARGUMENTS = {
  help: '',
  find: '<words>',
  memory: '',
  show: '<id>',
  edit: '<id> <text>',
  rm: '<id> [<id>…]',
  restore: '<id>',
  resolve: '<id> new|old|both',
  dedupe: '',
  status: '',
  compress: '',
  reindex: '',
  ui: '',
  prefs: '',
  add: '<text>',
  ok: '<p…>',
  no: '<p…>',
  learn: 'on|off',
};
export const MENU_VERBS = Object.keys(ARGUMENTS);

// A memory is a number (12 or #12); a habit has a p prefix (p3).
const ID = '(#?\\d+|p\\d+)';
const toId = (token) => (/^p/i.test(token) ? token.toLowerCase() : Number(token.replace('#', '')));
const toIds = (tokens) => [...new Set(tokens.trim().split(/ +/).map(toId))];

// Whole-message patterns. Anything that doesn't match exactly is an ordinary
// message, so "loci ทำงานยังไง" still reaches Claude.
const PATTERNS = [
  [/^loci(?: +help)?$/i, () => ({ name: 'help' })],
  [/^loci +find +(.+)$/i, (m) => ({ name: 'find', query: m[1] })],
  [new RegExp(`^loci +show +${ID}$`, 'i'), (m) => ({ name: 'show', id: toId(m[1]) })],
  [new RegExp(`^loci +edit +${ID} +(.+)$`, 'i'), (m) => ({ name: 'edit', id: toId(m[1]), text: m[2] })],
  [new RegExp(`^loci +rm((?: +${ID})+)$`, 'i'), (m) => ({ name: 'rm', ids: toIds(m[1]) })],
  [/^loci +restore +#?(\d+)$/i, (m) => ({ name: 'restore', id: Number(m[1]) })],
  [/^loci +resolve +#?(\d+) +(new|old|both)$/i, (m) => ({ name: 'resolve', id: Number(m[1]), choice: m[2].toLowerCase() })],
  [/^loci +forget +#?(\d+)$/i, (m) => ({ name: 'forget', id: Number(m[1]) })],
  [/^loci +(ok|no)((?: +p\d+)+)$/i, (m) => ({ name: m[1].toLowerCase(), ids: toIds(m[2]) })],
  [/^loci +add +(.+)$/i, (m) => ({ name: 'add', text: m[1] })],
  [/^loci +learn +(on|off)$/i, (m) => ({ name: 'learn', on: m[1].toLowerCase() === 'on' })],
  [/^loci +(memory|status|compress|reindex|prefs|ui|dedupe)$/i, (m) => ({ name: m[1].toLowerCase() })],
];

// `/loci …`, which is also the name of the recall skill.
const SLASH_LOCI = /^\/(?:loci-anchor:)?loci(?= |$)/i;
// `/loci-find …`, as inserted by the slash menu.
const SLASH_VERB = new RegExp(`^/loci-(${MENU_VERBS.join('|')})(?=\\s|$)([\\s\\S]*)$`, 'i');

/** The command a message is, or null if it should go to Claude. */
export function parseCommand(message) {
  if (typeof message !== 'string') return null;
  const line = message.trim();

  // Choosing a menu entry is unambiguously a command, so bad arguments get
  // usage help instead of being sent to Claude.
  const menu = SLASH_VERB.exec(line);
  if (menu) {
    const verb = menu[1].toLowerCase();
    return parsePlain(`loci ${verb} ${menu[2].trim()}`.trim()) ?? { name: 'usage', verb };
  }
  // Anything unrecognised after `/loci` is a question for the skill.
  return parsePlain(line.replace(SLASH_LOCI, 'loci'));
}

function parsePlain(line) {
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
  return readJson(await fetch(url, { headers: tokenHeaders(), signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) }));
}

export async function postJson(url, body) {
  return readJson(
    await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...tokenHeaders() },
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

const DEDUPE_LIST = 20;
const SHORT = 60;
const short = (text) => ellipsize(plainLine(text), SHORT);
const resolveHint = (id) => `loci resolve ${id} new|old|both`;

/** Why a memory is not in use and what to type about it; '' when it is. */
function standing(o) {
  if (o.superseded_by) return `not in use: ${why(o.superseded_reason, o.superseded_by)} → loci restore ${o.id}`;
  return o.conflicts_with ? `waiting for you: conflicts with #${o.conflicts_with} → ${resolveHint(o.id)}` : '';
}

const why = (reason, by) =>
  reason === 'rejected' ? 'you turned down this instruction' : reason === 'duplicate' ? `repeats #${by}` : `replaced by #${by}`;

const semanticLine = ({ on, model, indexed, total, reason }) =>
  on ? `semantic search: on (${model}, ${indexed}/${total} indexed)` : `semantic search: off (${printable(reason)}; words only)`;

function reviewLines({ waiting = [], setAside }) {
  const lines = [];
  for (const w of waiting) {
    lines.push('', `waiting: #${w.id} ${short(w.text)}`, `  against #${w.otherId} ${short(w.otherText)}`, `  → ${resolveHint(w.id)}`);
  }
  if (setAside?.count) {
    lines.push('', `set aside: ${setAside.count} (loci restore <id> puts one back)`);
    for (const o of setAside.recent) lines.push(`  #${o.id} ${why(o.reason, o.by)}: ${short(o.text)}`);
  }
  return lines;
}

const isHabit = (id) => typeof id === 'string';
const notFound = (id) => (isHabit(id) ? `${id} not found` : `#${id} not found in this project`);
const query = (params) => new URLSearchParams(params).toString();
const habitNumber = (id) => Number(id.slice(1));
const seenIn = (count) => `seen in ${count} session${count === 1 ? '' : 's'}`;
// A habit is proposed once it showed up in two sessions (see worker/learn.js).
const isWaiting = (p) => p.status === 'candidate' && p.sessions >= 2;

const habitSections = [
  ['Waiting for approval', isWaiting],
  ['Active', (p) => p.status === 'approved'],
  ['Seen once (not proposed yet)', (p) => p.status === 'candidate' && !isWaiting(p)],
  ['Rejected', (p) => p.status === 'rejected'],
];

async function showHabit(id, { get }) {
  const { preferences } = await get(`${BASE_URL}/prefs`);
  const p = preferences.find((row) => row.id === habitNumber(id));
  if (!p) return notFound(id);
  return [
    `${id} · ${p.status} · ${seenIn(p.sessions)}`,
    '',
    printable(p.text),
    '',
    `→ loci ok ${id} · loci no ${id} · loci edit ${id} <text> · loci rm ${id}`,
  ].join('\n');
}

async function decide(ids, status, { post }) {
  const lines = [];
  for (const id of ids) {
    const result = await post(`${BASE_URL}/prefs/decide`, { id: habitNumber(id), status });
    if (!result.updated) lines.push(notFound(id));
    else if (status === 'approved') lines.push(`Approved ${id}: ${printable(result.text)} (used from the next session)`);
    else lines.push(`Rejected ${id}: ${printable(result.text)} (won't be proposed again)`);
  }
  return lines.join('\n');
}

const COMMANDS = {
  help: async () => HELP,
  usage: async ({ verb }) => `Usage: /loci-${verb}${ARGUMENTS[verb] ? ` ${ARGUMENTS[verb]}` : ''}  (on one line)`,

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
    if (isHabit(id)) return showHabit(id, { get });
    const [o] = await get(`${BASE_URL}/observations?${query({ ids: id, projectSlug: projectSlug() })}`);
    if (!o) return notFound(id);
    const date = day(o.ts, { month: 'short', day: 'numeric', year: 'numeric' });
    return [
      `#${o.id}  ${glyphFor(o)}  ${[o.kind, o.status, date].filter(Boolean).join(' · ')}`,
      o.file && `file: ${plainLine(o.file)}`,
      standing(o),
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
    const result = isHabit(id)
      ? await post(`${BASE_URL}/prefs/edit`, { id: habitNumber(id), text })
      : await post(`${BASE_URL}/observations/edit`, { id, projectSlug: projectSlug(), text });
    if (!result.updated) return notFound(id);
    return `Updated ${isHabit(id) ? id : `#${id}`}.\nPrevious text: ${printable(result.previous)}`;
  },

  async rm({ ids }, { get, post, projectSlug }) {
    const memoryIds = ids.filter((id) => !isHabit(id));
    const slug = memoryIds.length ? projectSlug() : null;
    const found = memoryIds.length
      ? await get(`${BASE_URL}/observations?${query({ ids: memoryIds.join(','), projectSlug: slug })}`)
      : [];
    const lines = [];
    let deletedMemory = false;
    for (const id of ids) {
      if (isHabit(id)) {
        const result = await post(`${BASE_URL}/prefs/remove`, { id: habitNumber(id) });
        lines.push(result.deleted ? `Deleted ${id}: ${printable(result.previous)}` : notFound(id));
        continue;
      }
      const o = found.find((row) => row.id === id);
      const deleted = o && (await post(`${BASE_URL}/forget`, { id, projectSlug: slug })).deleted !== false;
      deletedMemory ||= Boolean(deleted);
      lines.push(deleted ? `Deleted #${id}: ${printable(o.text)}` : notFound(id));
    }
    if (deletedMemory) lines.push('The captured tool data these were summarized from stays in the database.');
    return lines.join('\n');
  },

  async prefs(command, { get }) {
    const { learning, preferences } = await get(`${BASE_URL}/prefs`);
    const lines = [`Learning: ${learning ? 'on' : 'off'}`];
    for (const [title, belongs] of habitSections) {
      const rows = preferences.filter(belongs);
      if (rows.length === 0) continue;
      lines.push('', title);
      for (const p of rows) {
        const seen = p.sessions > 0 ? `  (${seenIn(p.sessions)})` : '';
        lines.push(`  ${`p${p.id}`.padEnd(5)} ${printable(p.text)}${seen}`);
        if (isWaiting(p)) lines.push(`        → loci ok p${p.id} · loci edit p${p.id} <text> · loci no p${p.id}`);
      }
    }
    if (preferences.length === 0) {
      lines.push('', 'No habits yet. loci learn on starts learning, or loci add <text> writes one yourself.');
    }
    return lines.join('\n');
  },

  ok: ({ ids }, deps) => decide(ids, 'approved', deps),
  no: ({ ids }, deps) => decide(ids, 'rejected', deps),

  async add({ text }, { post }) {
    const { id } = await post(`${BASE_URL}/prefs/add`, { text });
    return id ? `Added p${id} (used from the next session)` : 'Nothing added.';
  },

  async learn({ on }, { post }) {
    await post(`${BASE_URL}/learning`, { on });
    return on
      ? 'Learning is on. Your messages are stored temporarily and summarized with claude -p when a session ends. Nothing is used until you approve it.'
      : 'Learning is off. Stored messages were deleted. Approved habits stay active; see loci prefs.';
  },

  async forget({ id }, { post, projectSlug }) {
    const result = await post(`${BASE_URL}/forget`, { id, projectSlug: projectSlug() });
    return result?.deleted === false ? `no observation #${id} — nothing deleted` : `forgot observation #${id}`;
  },

  async restore({ id }, { post, projectSlug }) {
    const result = await post(`${BASE_URL}/restore`, { id, projectSlug: projectSlug() });
    if (result.waitingOn) {
      return `#${id}: ${printable(result.text)}\nis waiting for your decision again, against #${result.waitingOn} → ${resolveHint(id)}`;
    }
    if (result.restored) {
      const asked = result.reopened ? `\n#${result.reopened} now waits for you → ${resolveHint(result.reopened)}` : '';
      return `Restored #${id}: ${printable(result.text)}${asked}`;
    }
    if (result.problem === 'waiting') return `#${id} is waiting for your decision → ${resolveHint(id)}`;
    if (result.problem === 'in-use') return `#${id} is already in use.`;
    return notFound(id);
  },

  async resolve({ id, choice }, { post, projectSlug }) {
    const result = await post(`${BASE_URL}/resolve`, { id, choice, projectSlug: projectSlug() });
    if (!result.resolved) return result.problem === 'not-waiting' ? `#${id} is not waiting for a decision.` : notFound(id);
    const mine = `#${id}: ${printable(result.text)}`;
    const theirs = `#${result.otherId}: ${printable(result.otherText)}`;
    if (choice === 'both') return `Using both:\n  ${mine}\n  ${theirs}`;
    const [kept, dropped, droppedId] = choice === 'new' ? [`Using ${mine}`, theirs, result.otherId] : [`Keeping ${theirs}`, mine, id];
    return `${kept}\nset aside ${dropped}\n(loci restore ${droppedId} puts it back)\nClaude is told from the next session.`;
  },

  async dedupe(command, { post, projectSlug }) {
    const { pairs } = await post(`${BASE_URL}/dedupe`, { projectSlug: projectSlug() });
    if (pairs.length === 0) return 'No repeated memories in this project.';
    const lines = pairs.slice(0, DEDUPE_LIST).map((p) => `  #${p.id} repeats #${p.kept}: ${short(p.text)}`);
    if (pairs.length > DEDUPE_LIST) lines.push(`  … ${pairs.length - DEDUPE_LIST} more (loci status counts them)`);
    return [`Set aside ${pairs.length} repeated memor${pairs.length === 1 ? 'y' : 'ies'}:`, ...lines, '  → loci restore <id> puts one back'].join('\n');
  },

  async status(command, { get, projectSlug }) {
    const stats = await get(`${BASE_URL}/stats?${query({ projectSlug: projectSlug() })}`);
    return [
      'worker: up',
      `last capture: ${stats.lastCaptureAt || '(none yet)'}`,
      `pending: ${stats.pending}`,
      stats.missingKeywords > 0 && `memories without search keywords: ${stats.missingKeywords} (loci reindex)`,
      stats.semantic && semanticLine(stats.semantic),
      ...reviewLines(stats),
    ]
      .filter((line) => line || line === '')
      .join('\n');
  },

  async compress(command, { post, projectSlug }) {
    const slug = projectSlug();
    await post(`${BASE_URL}/compress`, { projectSlug: slug, background: true });
    return `compressing pending events for ${slug} in the background`;
  },

  async ui(command, { post, open, project, sessionId }) {
    const { projectSlug, projectPath, isGit } = project();
    const { ticket } = await post(`${BASE_URL}/ui/ticket`, {});
    // After the #, so neither the ticket nor the folder is ever sent as part of a request.
    const address = new URLSearchParams({ t: ticket, p: projectSlug });
    // A plain folder may be remembered as part of one above it; the page works that out.
    if (isGit === false) address.set('d', projectPath);
    // The page names its browser tab after the session.
    if (sessionId) address.set('s', sessionId);
    const url = `${BASE_URL}/#${address}`;
    const once = 'The link signs the page in, works once and expires in 60 seconds.';
    if (!open || !open(url)) return `Loci viewer: ${url}\nOpen it in your browser. ${once}`;
    return `✓ Opened the Loci viewer in your browser\n  ${url}\n  (if nothing opened, paste this address in a browser. ${once})`;
  },

  async reindex(command, { post }) {
    const { pending } = await post(`${BASE_URL}/reindex`, {});
    if (pending === 0) return 'Every memory already has search keywords.';
    return `Adding search keywords to ${pending} memories in the background (uses your Claude quota).\nCheck progress with loci status.`;
  },
};

/** The program and arguments that open `url` in the default browser. */
export function browserCommand(url, platform = process.platform) {
  if (platform === 'darwin') return ['open', [url]];
  // cmd reads a bare & as the end of the command.
  if (platform === 'win32') return ['cmd', ['/c', 'start', '', url.replace(/&/g, '^&')]];
  return ['xdg-open', [url]];
}

/** Opens a URL in the default browser. Returns false when it could not start one. */
export function openInBrowser(url) {
  const [cmd, args] = browserCommand(url);
  try {
    const child = spawn(cmd, args, { stdio: 'ignore', detached: true });
    child.on('error', () => {});
    child.unref();
    return true;
  } catch {
    return false;
  }
}

/**
 * Runs a parsed command against the worker and returns the text to show.
 * `deps`: get(url), post(url, body), projectSlug(), project() (see projectFields),
 * open(url), sessionId. Never rejects.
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
