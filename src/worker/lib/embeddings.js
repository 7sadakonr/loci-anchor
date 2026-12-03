import crypto from 'node:crypto';
import { isLoopbackHost } from './auth.js';
import { ACTIVE } from './supersede.js';

const DEFAULT_URL = 'http://127.0.0.1:11434';
const DEFAULT_MODEL = 'bge-m3';
// A search waits this long for the model, then goes on by words alone.
const QUERY_TIMEOUT_MS = 1500;
const BATCH_TIMEOUT_MS = 30_000;
const BATCH = 16;
const MAX_CHARS = 4000;
// How long an answer to "is the model there?" is trusted.
const PROBE_TTL_MS = 60_000;
const INTERVAL_MS = 60_000;

/** Memories are only ever sent to a model server on this machine. */
function localBase(value) {
  try {
    const url = new URL(value);
    if (!/^https?:$/.test(url.protocol) || !isLoopbackHost(`${url.hostname}:0`)) return null;
    return url.origin;
  } catch {
    return null;
  }
}

const embedText = ({ file, text }) => (file ? `${file}\n${text}` : text).slice(0, MAX_CHARS);
const textHash = (row) => crypto.createHash('sha256').update(embedText(row)).digest('hex');

function unit(values) {
  if (!Array.isArray(values) || values.length === 0 || !values.every(Number.isFinite)) return null;
  const length = Math.hypot(...values);
  return length > 0 ? Float32Array.from(values, (x) => x / length) : null;
}

/**
 * Optional search by meaning through an Ollama on this machine. Everything here
 * gives up quietly: without it, searching is by words. No model is downloaded.
 */
export function createEmbedder({ env = process.env, fetch = globalThis.fetch, now = Date.now, queryTimeoutMs = QUERY_TIMEOUT_MS } = {}) {
  const base = localBase(env.LOCI_OLLAMA_URL || DEFAULT_URL);
  const model = env.LOCI_EMBED_MODEL || DEFAULT_MODEL;
  let known = null; // { reason: null when usable, until }
  let timer = null;
  let filling = false;

  async function call(path, signal, body) {
    const res = await fetch(`${base}${path}`, {
      signal,
      redirect: 'error', // a redirect could lead off this machine
      ...(body && { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
    });
    if (!res.ok) throw new Error(`Ollama answered ${res.status}`);
    return res.json();
  }

  /** Why the model cannot be used, or null when it can. */
  async function unavailable(signal) {
    if (!base) return 'LOCI_OLLAMA_URL is not an address on this machine';
    if (known && now() < known.until) return known.reason;
    let reason;
    try {
      const { models } = await call('/api/tags', signal);
      const wanted = [model, `${model}:latest`];
      reason = models.some((m) => wanted.includes(m.name)) ? null : `model ${model} is not installed`;
    } catch {
      reason = 'Ollama not found';
    }
    known = { reason, until: now() + PROBE_TTL_MS };
    return reason;
  }

  async function embed(texts, signal) {
    const { embeddings } = await call('/api/embed', signal, { model, input: texts });
    const vectors = Array.isArray(embeddings) && embeddings.length === texts.length ? embeddings.map(unit) : [null];
    if (vectors.includes(null)) throw new Error('Ollama did not answer with vectors');
    return vectors;
  }

  async function embedQuery(text) {
    const signal = AbortSignal.timeout(queryTimeoutMs);
    try {
      if (await unavailable(signal)) return null;
      return (await embed([text.slice(0, MAX_CHARS)], signal))[0];
    } catch {
      return null;
    }
  }

  const missing = (db) =>
    db
      .prepare(
        `SELECT o.id, o.file, o.text FROM observations o
         LEFT JOIN embeddings e ON e.observation_id = o.id AND e.model = ?
         WHERE e.observation_id IS NULL AND ${ACTIVE} ORDER BY o.id DESC`
      )
      .all(model);

  /** Stores a vector unless its memory was edited or removed while the model worked. */
  function store(db, row, vector) {
    const current = db.prepare('SELECT file, text FROM observations WHERE id=?').get(row.id);
    if (!current || textHash(current) !== textHash(row)) return false;
    db.prepare('INSERT OR REPLACE INTO embeddings (observation_id, model, text_hash, vector) VALUES (?, ?, ?, ?)').run(
      row.id,
      model,
      textHash(row),
      Buffer.from(vector.buffer)
    );
    return true;
  }

  /** Embeds the memories in use that have no vector from this model yet; returns how many. */
  async function backfill(db) {
    if (filling) return 0;
    filling = true;
    let stored = 0;
    try {
      const tried = new Set(); // so a round always ends
      while (!(await unavailable(AbortSignal.timeout(queryTimeoutMs)))) {
        const batch = missing(db)
          .filter((row) => !tried.has(`${row.id}:${textHash(row)}`))
          .slice(0, BATCH);
        if (batch.length === 0) break;
        for (const row of batch) tried.add(`${row.id}:${textHash(row)}`);
        const vectors = await embed(batch.map(embedText), AbortSignal.timeout(BATCH_TIMEOUT_MS));
        batch.forEach((row, i) => {
          if (store(db, row, vectors[i])) stored++;
        });
      }
    } catch {
      // tried again next round
    } finally {
      filling = false;
    }
    return stored;
  }

  async function status(db, projectId) {
    const reason = await unavailable(AbortSignal.timeout(queryTimeoutMs));
    if (reason) return { on: false, model, reason };
    const { total, indexed } = db
      .prepare(
        `SELECT COUNT(*) AS total, COUNT(e.observation_id) AS indexed FROM observations o
         LEFT JOIN embeddings e ON e.observation_id = o.id AND e.model = ?
         WHERE o.project_id = ? AND ${ACTIVE}`
      )
      .get(model, projectId);
    return { on: true, model, indexed, total };
  }

  /** Fills the index now and then every minute; resolves when the first round is done. */
  function start(db) {
    timer = setInterval(() => backfill(db), INTERVAL_MS);
    timer.unref();
    return backfill(db);
  }

  function stop() {
    clearInterval(timer);
  }

  return { model, embedQuery, backfill, status, start, stop };
}
