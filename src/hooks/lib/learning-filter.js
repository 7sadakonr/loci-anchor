const MAX_CHARS = 1000;

// Blocks whose content is not the person's own words, or that they marked as
// private. An unclosed one is removed through the end of the message.
const BLOCKS = [
  /<pasted_content\b[^>]*>[\s\S]*?(?:<\/pasted_content\b[^>]*>|$)/g,
  /<private>[\s\S]*?(?:<\/private>|$)/g,
];

// Messages Claude Code itself submits (task notifications, reminders, other
// sessions) arrive wrapped in a tag.
const AUTOMATIC = /^<[a-z][\w-]*[\s/>]/i;

const SECRETS = [
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g,
  /\bBearer\s+[A-Za-z0-9._~+/=-]{12,}/gi,
  /\beyJ[\w-]+\.[\w-]+\.[\w-]+/g,
  /\b(?:sk-[\w-]{16,}|gh[pousr]_\w{20,}|github_pat_\w{20,}|xox[abprs]-[\w-]{10,}|AKIA[0-9A-Z]{16}|AIza[\w-]{30,})/g,
  /(?:password|passwd|pwd|token|secret|api[_-]?key)["']?\s*[:=]\s*["']?[^\s"']+/gi,
  // Any long run mixing upper case, lower case and digits looks like a key.
  // Slashes are excluded so file paths survive.
  /(?<![\w+=-])(?=[\w+=-]*[a-z])(?=[\w+=-]*[A-Z])(?=[\w+=-]*\d)[\w+=-]{32,}/g,
];

/** Best-effort removal of things that look like credentials. */
export function redactSecrets(text) {
  return SECRETS.reduce((result, pattern) => result.replace(pattern, '[redacted]'), text);
}

/** The part of a submitted message that may be learned from, or null. */
export function promptForLearning(message) {
  if (typeof message !== 'string') return null;
  const own = BLOCKS.reduce((text, pattern) => text.replace(pattern, ''), message).trim();
  if (!own || AUTOMATIC.test(own)) return null;
  return redactSecrets(own).slice(0, MAX_CHARS);
}
