// Light, dark, or whatever the system says. This runs in the head, so a chosen
// theme is on the page before anything is drawn.
const THEME_KEY = 'loci-theme';
const THEMES = ['system', 'light', 'dark'];

// Storage can be turned off in the browser; a choice then lasts until a reload.
function readTheme() {
  try {
    const stored = localStorage.getItem(THEME_KEY);
    return THEMES.includes(stored) ? stored : 'system';
  } catch { return 'system'; }
}

// The stylesheet follows the system unless the root element names a theme.
function applyTheme(theme) {
  const root = document.documentElement;
  if (!root) return;
  if (theme === 'system') delete root.dataset.theme;
  else root.dataset.theme = theme;
}

function markTheme(theme) {
  for (const b of document.querySelectorAll('[data-theme-choice]')) b.setAttribute('aria-pressed', String(b.dataset.themeChoice === theme));
}

function chooseTheme(theme) {
  try { localStorage.setItem(THEME_KEY, theme); } catch { /* kept until a reload */ }
  applyTheme(theme);
  markTheme(theme);
}

applyTheme(readTheme());

document.addEventListener('DOMContentLoaded', () => {
  for (const b of document.querySelectorAll('[data-theme-choice]')) b.onclick = () => chooseTheme(b.dataset.themeChoice);
  markTheme(readTheme());
});
