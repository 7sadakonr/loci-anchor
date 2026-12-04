// The habits page: how Claude should behave, shared by every project.
// How many suggestions wait on the developer, counted on the habits button and in the tab name.
let waitingCount = 0;

function showWaiting(count) {
  waitingCount = count || 0;
  const label = waitingCount ? `Claude's habits, ${waitingCount} waiting` : 'Claude\'s habits';
  $('waiting').hidden = !waitingCount;
  $('waiting').textContent = waitingCount ? String(waitingCount) : '';
  $('habitsButton').ariaLabel = label;
  $('habitsButton').title = label;
  retitle();
}

const countedTitle = (title) => (waitingCount && readNotify() !== 'off' ? `(${waitingCount}) ${title}` : title);

// How a new suggestion is told: not at all, on the page, or by the system as well.
// Kept in this browser, like the theme.
const NOTIFY_KEY = 'loci-notify';
const NOTIFY = { off: 'Off', page: 'In page', desktop: 'Desktop' };
const SEEN_KEY = 'loci-habit-seen';
const SUGGESTION = 'Claude suggests a new habit';
let notifyKept = 'page';
let seenHabit; // the newest suggestion this tab has heard of; undefined until read

function readStore(key) {
  try { return localStorage.getItem(key); } catch { return null; }
}

function writeStore(key, value) {
  try { localStorage.setItem(key, value); } catch { /* kept until a reload */ }
}

function readNotify() {
  const stored = readStore(NOTIFY_KEY);
  return Object.hasOwn(NOTIFY, stored ?? '') ? stored : notifyKept;
}

function saveNotify(choice) {
  notifyKept = choice;
  writeStore(NOTIFY_KEY, choice);
}

// Returns why the choice could not be taken, or nothing. The browser only asks on a press.
async function chooseNotify(choice) {
  if (choice === 'desktop') {
    if (typeof Notification === 'undefined') return 'This browser has no desktop notifications';
    if (await Notification.requestPermission() !== 'granted') return 'The browser did not allow desktop notifications. Allow them in the site settings of this page';
  }
  saveNotify(choice);
  retitle();
  return '';
}

// Each open tab remembers for itself; the stored mark keeps a reload from telling it again.
// With nothing stored this is a first look, and what already waits is only on the habits button.
function isNewSuggestion(newest) {
  if (!Number.isInteger(newest)) return false;
  if (seenHabit === undefined) seenHabit = readStore(SEEN_KEY) === null ? null : Number(readStore(SEEN_KEY));
  const rose = seenHabit !== null && newest > seenHabit;
  if (seenHabit === null || newest > seenHabit) {
    seenHabit = newest;
    writeStore(SEEN_KEY, String(newest));
  }
  return rose;
}

function showDesktop() {
  if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return;
  // Some browsers allow notifications only from a service worker and throw here.
  try {
    const shown = new Notification(SUGGESTION, { body: 'Open Loci to decide on it', icon: '/ui/logo.svg', tag: 'loci-habit' });
    shown.onclick = () => { window.focus(); openTab('habits'); shown.close(); };
  } catch { /* the habits button and the tab name still say it */ }
}

function alertSuggestion(newest) {
  if (!isNewSuggestion(newest)) return;
  const choice = readNotify();
  if (choice === 'off') return;
  // On the habits page the suggestion appears by itself.
  if (activeTab() !== 'habits') $('note').replaceChildren(`${SUGGESTION} `, button('View', () => openTab('habits'), 'link'));
  if (choice === 'desktop' && document.hidden) showDesktop();
}

function sortHabits(preferences) {
  const as = (status) => preferences.filter((p) => p.status === status);
  return {
    waiting: preferences.filter((p) => p.status !== 'approved' && p.status !== 'rejected'),
    used: as('approved'),
    unused: as('rejected'),
  };
}

// Claude is given only so many habits, the earliest first; these are the ones left out.
const overLimit = (preferences, limit) => new Set(preferences.filter((p) => p.status === 'approved').slice(limit).map((p) => p.id));

const MAX_HABIT_INPUT = 500;
// The habits left out when the list was last read.
let leftOut = new Set();

const addedNote = (id, over) => (over ? `Added p${id}, but it is not given to Claude until fewer habits are in use` : `Added p${id}. It applies from the next session`);

function habitForm(p) {
  const area = el('textarea', { value: p.text, maxLength: MAX_HABIT_INPUT, ariaLabel: `Text of habit p${p.id}` });
  const save = button('Save changes', async () => {
    try {
      const r = await api('/prefs/edit', { id: p.id, text: area.value });
      note(r.updated ? `Updated p${p.id}. Previous text: ${r.previous}` : 'Could not save the change');
      await loadHabits();
    } catch (e) { fail(e); }
  }, 'act primary');
  const cancel = button('Cancel', () => loadHabits().catch(fail));
  return el('div', { className: 'editing' }, area, el('div', { className: 'row' }, save, cancel));
}

function habitItem(p, left, limit) {
  const decide = (status) => async () => {
    try { await api('/prefs/decide', { id: p.id, status }); await loadHabits(); } catch (e) { fail(e); }
  };
  const li = el('li', { className: 'habit' });
  const row = el('div', { className: 'row' });
  if (p.status !== 'approved') row.append(button('Use this habit', decide('approved'), p.status === 'rejected' ? 'act' : 'act primary'));
  if (p.status !== 'rejected') row.append(button(p.status === 'approved' ? 'Stop using' : 'Do not use', decide('rejected')));
  row.append(button('Edit', () => {
    const form = habitForm(p);
    li.className = '';
    li.replaceChildren(form);
    form.querySelector('textarea').focus();
  }));
  row.append(confirmButton('Delete', async () => { await api('/prefs/remove', { id: p.id }); await loadHabits(); }));
  const meta = el('div', { className: 'meta' });
  if (p.sessions) meta.append(el('span', { textContent: `Seen in ${plural(p.sessions, 'session')}` }));
  if (p.explicit) meta.append(el('span', { textContent: 'Set by you' }));
  if (left.has(p.id)) meta.append(el('span', { className: 'over', textContent: `Over the limit of ${limit}, not given to Claude` }));
  meta.append(el('span', { textContent: `p${p.id}` }));
  li.append(el('p', { className: 'text', textContent: p.text }), el('div', { className: 'foot' }, meta, row));
  return li;
}

async function loadHabits() {
  const stale = latest('habits');
  const { learning, limit, preferences } = await api('/prefs');
  if (stale()) return;
  const status = el('p', { className: 'quiet' }, `Learning is ${learning ? 'on' : 'off'} · Notifications: ${NOTIFY[readNotify()]} · `,
    button('Change in Settings', () => openTab('settings'), 'link'));

  const { waiting, used, unused } = sortHabits(preferences);
  showWaiting(waiting.length);
  const left = leftOut = overLimit(preferences, limit);
  const items = (list) => list.map((p) => habitItem(p, left, limit));
  $('suggestions').hidden = !waiting.length;
  $('suggestTitle').textContent = `Claude suggests (${waiting.length})`;
  $('suggestList').replaceChildren(...items(waiting));
  const groups = [['In use', used], ['Not used', unused]]
    .filter(([, list]) => list.length).map(([title, list]) => group(`${title} (${list.length})`, items(list)));
  if (!preferences.length) groups.push(empty('No habits for Claude yet. Write one above'));

  $('habitList').replaceChildren(status, ...groups);
}

// The text stays in the box until the worker has taken it.
async function addHabit() {
  const input = $('habitText');
  const text = input.value.trim();
  if (!text || $('addHabit').disabled) return;
  $('addHabit').disabled = true;
  try {
    const { id } = await api('/prefs/add', { text });
    if (!id) return note('Could not add the habit');
    input.value = '';
    await loadHabits();
    note(addedNote(id, leftOut.has(id)));
  } finally {
    $('addHabit').disabled = false;
  }
}

document.addEventListener('DOMContentLoaded', () => {
  $('newHabit').onsubmit = (event) => {
    event.preventDefault();
    addHabit().catch(fail);
  };
});

TABS.habits = { title: 'Claude\'s habits', source: 'All projects', hint: 'How Claude takes your direction and answers you, in every project. Only the ones in use apply, from the next session', load: loadHabits };
