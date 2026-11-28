export function stripPrivate(text) {
  return text.replace(/<private>[\s\S]*?<\/private>/g, '');
}
