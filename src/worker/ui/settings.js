// The settings page. Its buttons are in the page already, so a redraw only says
// what is in force. The theme buttons look after themselves, in theme.js.
function markChoice(attribute, value) {
  for (const b of document.querySelectorAll(`[data-${attribute}]`)) b.setAttribute('aria-pressed', String(b.dataset[attribute] === value));
}

const NOTIFY_TEXT = 'A message here and a count in the tab name. Desktop adds a system notification while a Loci tab is open. Kept in this browser';

function showNotify(problem = '') {
  markChoice('notify', readNotify());
  $('notifyText').textContent = problem || NOTIFY_TEXT;
}

async function loadSettings() {
  const stale = latest('settings');
  const [{ learning }, { model, fixedBy }] = await Promise.all([api('/prefs'), api('/settings')]);
  if (stale()) return;
  showNotify();
  markChoice('learning', learning ? 'on' : 'off');
  $('learningText').textContent = learning
    ? 'Loci keeps what you type until it has learned from it, and suggests habits for you to decide on. Turning this off deletes what is not yet learned from'
    : 'Loci will not suggest new habits. Turning learning off deletes what was not yet learned from';
  markChoice('model', fixedBy ? '' : model);
  for (const b of document.querySelectorAll('[data-model]')) b.disabled = Boolean(fixedBy);
  $('modelText').textContent = fixedBy
    ? `Set by LOCI_MODEL to ${fixedBy}. Remove that variable and restart the worker to choose here`
    : 'Writes summaries, titles and habit suggestions, from the next call on. Sonnet uses more of your Claude quota';
}

function change(path, body) {
  return async () => {
    try {
      await api(path, body);
      await loadSettings();
    } catch (e) { fail(e); }
  };
}

document.addEventListener('DOMContentLoaded', () => {
  for (const b of document.querySelectorAll('[data-learning]')) b.onclick = change('/learning', { on: b.dataset.learning === 'on' });
  for (const b of document.querySelectorAll('[data-model]')) b.onclick = change('/settings', { model: b.dataset.model });
  for (const b of document.querySelectorAll('[data-notify]')) b.onclick = () => chooseNotify(b.dataset.notify).then(showNotify).catch(fail);
});

TABS.settings = { title: 'Settings', source: '', hint: 'Changes are saved as you press them', load: loadSettings };
