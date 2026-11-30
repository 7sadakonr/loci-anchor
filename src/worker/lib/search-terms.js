// Words too common to say anything about what is being looked for.
const STOPWORDS = new Set(
  (
    'a an and are be been by did do does for from how i in is it of on or our that the this to was we were what when where which why with ' +
    'การ ก็ กับ ของ ความ คือ ครับ คะ ค่ะ จะ จาก ซึ่ง ด้วย ได้ ตัว ที่ ทำ นะ นั้น นี้ ใน ไป มา มี ไม่ ยัง ยังไง เป็น และ แล้ว ว่า ' +
    'หรือ ให้ ไหม ไว้ อยู่ อย่างไร อะไร อัน เรื่อง เลย'
  )
    .normalize('NFC')
    .split(' ')
);

// Thai is written without spaces, so words come from the platform's
// dictionary-based segmenter rather than from splitting on whitespace.
const segmenter = new Intl.Segmenter('th', { granularity: 'word' });
const normalize = (text) => String(text ?? '').normalize('NFC').toLowerCase();

/** The distinct meaningful words of a query, in order. */
export function queryTerms(query) {
  const words = Array.from(segmenter.segment(normalize(query)))
    .filter((s) => s.isWordLike)
    .map((s) => s.segment)
    .filter((word) => word.length > 1 && !STOPWORDS.has(word));
  return [...new Set(words)];
}

function contains(haystack, term) {
  // A very short Latin word ("db") inside another word is noise, so it has to
  // start one. Longer words may sit inside camelCase or compound names.
  if (/^[a-z0-9]{1,3}$/.test(term)) return new RegExp(`(?<![a-z0-9])${term}`).test(haystack);
  return haystack.includes(term);
}

/**
 * Observations matching at least one query word, best first: more distinct
 * words matched, then more neighbouring words still found together (which
 * rewards a compound the segmenter split), then newer.
 */
export function rankObservations(query, observations, limit = Infinity) {
  const terms = queryTerms(query);
  if (terms.length === 0) return [];

  return observations
    .map((o) => {
      const haystack = normalize(`${o.text}\n${o.file ?? ''}\n${o.keywords ?? ''}`);
      const matched = terms.filter((term) => contains(haystack, term)).length;
      const together = terms
        .slice(1)
        .filter((term, i) => haystack.includes(terms[i] + term) || haystack.includes(`${terms[i]} ${term}`)).length;
      return { o, matched, together };
    })
    .filter((r) => r.matched > 0)
    .sort(
      (a, b) =>
        b.matched - a.matched ||
        b.together - a.together ||
        String(b.o.ts).localeCompare(String(a.o.ts)) ||
        b.o.id - a.o.id
    )
    .slice(0, limit)
    .map((r) => r.o);
}
