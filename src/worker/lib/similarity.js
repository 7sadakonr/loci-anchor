// Only near-copies: anything looser is the model's call, made during compression.
const THRESHOLD = 0.9;

const normalise = (text) =>
  String(text ?? '')
    .normalize('NFC')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[.!?。…]+$/u, '');

function trigrams(text) {
  const grams = new Set();
  for (let i = 0; i + 3 <= text.length; i++) grams.add(text.slice(i, i + 3));
  return grams;
}

const numbers = (text) => (text.match(/\d+(?:[.,]\d+)*/g) ?? []).join(' ');

function jaccard(a, b) {
  let shared = 0;
  for (const gram of a) if (b.has(gram)) shared++;
  return shared / (a.size + b.size - shared || 1);
}

const shapes = new WeakMap();

// Worked out once per row: a project's rows are compared with each other.
function shapeOf(row) {
  let shape = shapes.get(row);
  if (!shape || shape.source !== row.text) {
    const text = normalise(row.text);
    shape = { source: row.text, text, grams: trigrams(text), numbers: numbers(text) };
    shapes.set(row, shape);
  }
  return shape;
}

/** Whether two rows differ only in case, spacing or final punctuation. */
export const sameText = (a, b) => shapeOf(a).text === shapeOf(b).text;

/** Whether two memory rows say the same thing about the same file. */
export function sameMemory(a, b) {
  if (a.project_id !== b.project_id || a.kind !== b.kind || (a.file || null) !== (b.file || null)) return false;
  const x = shapeOf(a);
  const y = shapeOf(b);
  if (x.text === y.text) return true;
  if (x.numbers !== y.numbers) return false;
  // Sets this different in size cannot reach the threshold.
  if (Math.min(x.grams.size, y.grams.size) < THRESHOLD * Math.max(x.grams.size, y.grams.size)) return false;
  return x.grams.size > 0 && jaccard(x.grams, y.grams) >= THRESHOLD;
}

export const findDuplicate = (candidate, rows) => rows.find((row) => sameMemory(candidate, row));
