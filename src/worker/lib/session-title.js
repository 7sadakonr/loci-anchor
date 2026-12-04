// The name Claude Code gave a session, read from its transcript. The format is
// Claude Code's own: when it cannot be read, the session simply has no name.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// Only an id of this shape becomes part of a file name.
const SESSION_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_SESSIONS = 50;
const NEWLINE = 10;
const FIELDS = { 'custom-title': 'customTitle', 'ai-title': 'aiTitle' };

const defaultProjectsDir = () => path.join(process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude'), 'projects');

function findTranscript(projectsDir, id) {
  for (const dir of fs.readdirSync(projectsDir)) {
    const file = path.join(projectsDir, dir, `${id}.jsonl`);
    if (fs.existsSync(file)) return file;
  }
  return null;
}

function readFrom(file, start, end) {
  const bytes = Buffer.alloc(end - start);
  const fd = fs.openSync(file, 'r');
  try {
    return bytes.subarray(0, fs.readSync(fd, bytes, 0, bytes.length, start));
  } finally {
    fs.closeSync(fd);
  }
}

function takeTitles(text, entry) {
  for (const line of text.split('\n')) {
    // Cheap test first; the parse then rules out a record merely quoted in a message.
    if (!line.includes('-title"')) continue;
    try {
      const record = JSON.parse(line);
      const title = record[FIELDS[record.type]];
      if (typeof title === 'string' && title.trim()) entry.titles[record.type] = title.trim();
    } catch {
      // not a record
    }
  }
}

/** Returns `read(sessionId)`: the session's name or null. Only what was added since the last call is read. */
export function createTitleReader({ projectsDir = defaultProjectsDir() } = {}) {
  const known = new Map(); // id -> { file, offset, size, mtimeMs, titles }

  return function read(id) {
    if (typeof id !== 'string' || !SESSION_ID.test(id)) return null;
    try {
      let entry = known.get(id);
      if (!entry) {
        const file = findTranscript(projectsDir, id);
        if (!file) return null;
        entry = { file, offset: 0, size: 0, mtimeMs: 0, titles: {} };
        if (known.size >= MAX_SESSIONS) known.delete(known.keys().next().value);
        known.set(id, entry);
      }
      const { size, mtimeMs } = fs.statSync(entry.file);
      if (size !== entry.size || mtimeMs !== entry.mtimeMs) {
        // A file that shrank, or changed without growing, was written anew.
        if (size <= entry.size) Object.assign(entry, { offset: 0, titles: {} });
        const added = readFrom(entry.file, entry.offset, size);
        // A line still being written waits for its end.
        const whole = added.lastIndexOf(NEWLINE) + 1;
        takeTitles(added.toString('utf8', 0, whole), entry);
        Object.assign(entry, { offset: entry.offset + whole, size, mtimeMs });
      }
      return entry.titles['custom-title'] ?? entry.titles['ai-title'] ?? null;
    } catch {
      known.delete(id);
      return null;
    }
  };
}
