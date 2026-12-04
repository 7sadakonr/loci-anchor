// The habits page: how Claude should behave, shared by every project.
// How many suggestions wait on the developer, said beside its place in the sidebar.
function showWaiting(count) {
  $('waiting').hidden = !count;
  $('waiting').textContent = count ? `${count} waiting` : '';
}

function habitItem(p) {
  const decide = (status) => async () => {
    try { await api('/prefs/decide', { id: p.id, status }); await loadHabits(); } catch (e) { fail(e); }
  };
  const row = el('div', { className: 'row' });
  if (p.status !== 'approved') row.append(button('Use this habit', decide('approved'), p.status === 'rejected' ? 'act' : 'act primary'));
  if (p.status !== 'rejected') row.append(button(p.status === 'approved' ? 'Stop using' : 'Do not use', decide('rejected')));
  row.append(confirmButton('Delete', async () => { await api('/prefs/remove', { id: p.id }); await loadHabits(); }));
  const meta = el('div', { className: 'meta' });
  if (p.sessions) meta.append(el('span', { textContent: `Seen in ${plural(p.sessions, 'session')}` }));
  if (p.explicit) meta.append(el('span', { textContent: 'Set by you' }));
  meta.append(el('span', { textContent: `p${p.id}` }));
  return el('li', { className: 'habit' }, el('p', { className: 'text', textContent: p.text }), el('div', { className: 'foot' }, meta, row));
}

async function loadHabits() {
  const stale = latest('habits');
  const { learning, preferences } = await api('/prefs');
  if (stale()) return;
  const toggle = button(learning ? 'Turn learning off' : 'Turn learning on', async () => {
    try { await api('/learning', { on: !learning }); await loadHabits(); } catch (e) { fail(e); }
  });
  const panel = el('div', { className: 'learning' },
    el('p', {}, el('strong', { textContent: learning ? 'Learning is on' : 'Learning is off' }),
      el('span', { textContent: learning ? 'Loci notices how you want Claude to behave and suggests habits for you to decide on' : 'Loci will not suggest new habits' })),
    toggle);

  const isPending = (p) => p.status !== 'approved' && p.status !== 'rejected';
  showWaiting(preferences.filter(isPending).length);
  const groups = [
    ['Waiting on you', preferences.filter(isPending)],
    ['In use', preferences.filter((p) => p.status === 'approved')],
    ['Not used', preferences.filter((p) => p.status === 'rejected')],
  ].filter(([, list]) => list.length).map(([title, list]) => group(`${title} (${list.length})`, list.map(habitItem)));

  $('habitList').replaceChildren(panel, ...(groups.length ? groups : [empty('No habits suggested for Claude yet')]));
}

TABS.habits = { hint: 'How Claude should behave with you, in every project. Only the ones you accept apply, from the next session', load: loadHabits };
