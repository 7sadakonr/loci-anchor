import { byCoverage, byNewest, matchObservations, queryTerms } from './search-terms.js';
import { score } from './score.js';

// The index holds three-character pieces, so shorter words are not in it.
const MIN_INDEXED = 3;
// A word in the memory or its tags says more than one in a file's path.
const COLUMN_WEIGHTS = '1.0, 1.0, 0.5';
// Relevance closer than this to the best of its group counts as equal: a few
// characters' difference in length says nothing about which memory is wanted.
const SAME_RELEVANCE = 0.9;
const RRF_K = 60;
// Cosine below this is taken to be no relation at all.
const MIN_SIMILARITY = 0.5;
const MAX_NEIGHBOURS = 20;

/** How rare and how frequent the query's words are in each memory (bm25), by id. */
function relevance(db, projectId, query) {
  const terms = queryTerms(query).filter((term) => [...term].length >= MIN_INDEXED);
  if (terms.length === 0) return new Map();
  // Quoted, so nothing typed is read as the index's own query language.
  const match = terms.map((term) => `"${term.replaceAll('"', '""')}"`).join(' OR ');
  try {
    const found = db
      .prepare(
        `SELECT o.id, -bm25(observations_fts, ${COLUMN_WEIGHTS}) AS value
         FROM observations_fts JOIN observations o ON o.id = observations_fts.rowid
         WHERE observations_fts MATCH ? AND o.project_id = ?`
      )
      .all(match, projectId);
    return new Map(found.map((row) => [row.id, row.value]));
  } catch {
    return new Map(); // no index on this Node
  }
}

/**
 * The offered rows holding the query's words, best first. Covering more of the
 * question comes first, then the rarer words (bm25); among about equals, the
 * better standing memory, then the newer.
 */
function byWords(db, projectId, query, rows, now) {
  const matches = matchObservations(query, rows);
  if (matches.length === 0) return [];
  const bm25 = relevance(db, projectId, query);
  for (const match of matches) {
    match.value = bm25.get(match.o.id) ?? 0;
    match.standing = score(match.o, now);
  }
  matches.sort((a, b) => byCoverage(a, b) || b.value - a.value);
  let leader;
  let band = 0;
  for (const match of matches) {
    if (!leader || byCoverage(leader, match) || match.value < leader.value * SAME_RELEVANCE) {
      leader = match;
      band++;
    }
    match.band = band;
  }
  return matches.sort((a, b) => a.band - b.band || b.standing - a.standing || byNewest(a, b)).map((m) => m.o);
}

const asVector = (blob) => new Float32Array(blob.buffer.slice(blob.byteOffset, blob.byteOffset + blob.byteLength));

/** The offered rows closest in meaning to the query. Vectors are unit length. */
function byMeaning(db, projectId, rows, queryVector, model) {
  const offered = new Map(rows.map((row) => [row.id, row]));
  return db
    .prepare(
      `SELECT e.observation_id AS id, e.vector FROM embeddings e JOIN observations o ON o.id = e.observation_id
       WHERE o.project_id = ? AND e.model = ?`
    )
    .all(projectId, model)
    .flatMap(({ id, vector }) => {
      if (!offered.has(id) || vector.byteLength !== queryVector.byteLength) return [];
      const stored = asVector(vector);
      const similarity = queryVector.reduce((sum, x, i) => sum + x * stored[i], 0);
      return similarity >= MIN_SIMILARITY ? [{ id, similarity }] : [];
    })
    .sort((a, b) => b.similarity - a.similarity || b.id - a.id)
    .slice(0, MAX_NEIGHBOURS)
    .map(({ id }) => offered.get(id));
}

/** Reciprocal rank fusion: a place near the top of either list counts, both count more. */
function fuse(lists) {
  const totals = new Map();
  for (const list of lists) {
    list.forEach((row, i) => {
      const entry = totals.get(row.id) ?? { row, total: 0 };
      entry.total += 1 / (RRF_K + i + 1);
      totals.set(row.id, entry);
    });
  }
  return [...totals.values()].sort((a, b) => b.total - a.total).map(({ row }) => row);
}

/**
 * Searches `rows`, one project's candidate memories: by words, and with
 * `queryVector` (made by `model`) by meaning as well.
 */
export function retrieve(db, { projectId, query, rows, limit = Infinity, queryVector, model, now = new Date() }) {
  const words = byWords(db, projectId, query, rows, now);
  if (!queryVector) return words.slice(0, limit);
  return fuse([words, byMeaning(db, projectId, rows, queryVector, model)]).slice(0, limit);
}
