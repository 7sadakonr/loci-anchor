// The habits page: how Claude should behave, shared by every project.
// How many suggestions wait on the developer, said beside its place in the sidebar.
function showWaiting(count) {
  $('waiting').hidden = !count;
  $('waiting').textContent = count ? `${count} waiting` : '';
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
  const status = el('p', { className: 'quiet' }, learning ? 'Learning is on. ' : 'Learning is off. ',
    button('Change in Settings', () => openTab('settings'), 'link'));

  const isPending = (p) => p.status !== 'approved' && p.status !== 'rejected';
  showWaiting(preferences.filter(isPending).length);
  const left = leftOut = overLimit(preferences, limit);
  const groups = [
    ['Waiting on you', preferences.filter(isPending)],
    ['In use', preferences.filter((p) => p.status === 'approved')],
    ['Not used', preferences.filter((p) => p.status === 'rejected')],
  ].filter(([, list]) => list.length).map(([title, list]) => group(`${title} (${list.length})`, list.map((p) => habitItem(p, left, limit))));

  $('habitList').replaceChildren(status, ...(groups.length ? groups : [empty('No habits for Claude yet. Write one above')]));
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

TABS.habits = { title: 'Claude\'s habits', source: 'All projects', hint: 'How Claude should behave with you, in every project. Only the ones in use apply, from the next session', load: loadHabits };
