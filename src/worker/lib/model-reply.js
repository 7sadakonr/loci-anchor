import { plainLine, ellipsize } from '../../hooks/lib/banner.js';

const MAX_KEYWORD_CHARS = 500;
// Longer than asked for, but still whole beside a file name in the banner.
const MAX_TITLE_GRAPHEMES = 55;

/**
 * Models often wrap JSON in a ```json ... ``` fence, or add a stray word
 * before/after it, even when told to respond with JSON only. Pull out the
 * first balanced {...} block rather than assuming the whole string parses.
 */
export function extractJson(output) {
  const start = output.indexOf('{');
  if (start === -1) throw new Error('no JSON object found in model output');
  let depth = 0;
  let inString = false;
  for (let i = start; i < output.length; i++) {
    const char = output[i];
    if (inString) {
      if (char === '\\') i++;
      else if (char === '"') inString = false;
    } else if (char === '"') inString = true;
    else if (char === '{') depth++;
    else if (char === '}') {
      depth--;
      if (depth === 0) return JSON.parse(output.slice(start, i + 1));
    }
  }
  throw new Error('unterminated JSON object in model output');
}

/** The space-separated form search keywords are stored in; '' if unusable. */
export function toKeywords(value) {
  const words = Array.isArray(value) ? value : [value];
  return words
    .filter((word) => typeof word === 'string')
    .map((word) => word.trim())
    .filter(Boolean)
    .join(' ')
    .slice(0, MAX_KEYWORD_CHARS);
}

/** The one-line headline a note is listed by; null if unusable. */
export function toTitle(value) {
  const title = typeof value === 'string' ? plainLine(value) : '';
  return title ? ellipsize(title, MAX_TITLE_GRAPHEMES) : null;
}
