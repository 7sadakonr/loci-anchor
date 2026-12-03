// Which language memories are written in. Set LOCI_LANG to a code ("th", "ja")
// or a name ("Japanese"); "auto" follows the language the developer writes in.
// Unset or unusable means English, as before.
const CODE = /^[a-z]{2,3}(-[a-z]{2,4})?$/i;
const NAME = /^[a-z]+([ -][a-z]+)?$/i;
const MAX_CHARS = 30;

const names = new Intl.DisplayNames(['en'], { type: 'language' });

/** 'English', another language's name, or null for "auto". */
export function memoryLanguage(env = process.env) {
  const raw = String(env.LOCI_LANG ?? '').trim();
  if (!raw) return 'English';
  if (raw.toLowerCase() === 'auto') return null;
  if (raw.length > MAX_CHARS) return 'English';
  if (CODE.test(raw)) {
    try {
      return names.of(raw) || 'English';
    } catch {
      return 'English';
    }
  }
  // The value ends up inside a prompt, so only plain words are let through.
  return NAME.test(raw) ? raw : 'English';
}

export const inLanguage = (lang) => (lang ? `in ${lang}` : 'in the language the developer mostly writes in');

/** The sentence that says what language a note's text is written in. */
export function textInstruction(lang) {
  return `Write "text" ${inLanguage(lang)}.`;
}

/** What every prompt that produces keywords asks for. */
export function keywordInstruction(lang) {
  const languages =
    lang === 'English' || lang === 'Thai'
      ? 'both Thai and English'
      : lang
        ? `${lang}, Thai and English`
        : 'English, Thai and the language the note is written in';
  return (
    `"keywords" is a list of 5-15 search terms someone might later type to find the note, in ${languages}: ` +
    'the main actions and subjects, synonyms, and Thai transliterations of technical words (e.g. "ติดตั้ง", "install", "ล็อกอิน", "login").'
  );
}

/** The instruction for the session summary's language. */
export function summaryInstruction(lang) {
  return `Write it ${inLanguage(lang)}; keep the labels Requested, Completed, Next as they are.`;
}
