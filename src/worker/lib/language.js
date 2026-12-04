// Memories are written in the language the developer writes in, so no setting
// is needed. Keywords always include English and Thai, so a search in either
// finds a note whatever language it was written in.
export const TEXT_INSTRUCTION = 'Write "text" in the language the developer mostly writes in.';

export const TITLE_INSTRUCTION =
  '"title" is a short headline for the note: one complete phrase of at most 45 characters, in the same language as the note, that reads whole on its own.';

export const KEYWORD_INSTRUCTION =
  '"keywords" is a list of 5-15 search terms someone might later type to find the note, in English, Thai and the language the note is written in: ' +
  'the main actions and subjects, synonyms, and Thai transliterations of technical words (e.g. "ติดตั้ง", "install", "ล็อกอิน", "login").';

export const SUMMARY_INSTRUCTION =
  'Write it in the language the developer mostly writes in; keep the labels Requested, Completed, Next as they are.';
