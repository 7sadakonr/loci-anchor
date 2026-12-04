// The memory tab: search, filters, and every memory with where it stands, as a list or a graph.
const LIMIT = 200;
let kind = '';
let timer = null;
const openIds = new Set();
let view = 'list';
let resumeFor = null;

function editForm(o) {
  const area = el('textarea', { value: o.text, ariaLabel: `Text of memory #${o.id}` });
  const save = button('Save changes', async () => {
    try {
      const r = await api('/observations/edit', { id: o.id, projectSlug: project, text: area.value });
      note(r.updated ? `Updated #${o.id}. Previous text: ${r.previous}` : 'Could not save the change');
      await loadMemory();
    } catch (e) { fail(e); }
  }, 'act primary');
  const cancel = button('Cancel', () => loadMemory().catch(fail));
  return el('div', { className: 'editing' }, area, el('div', { className: 'row' }, save, cancel));
}

// Only what Claude is still told to do is held above the list.
const pinnedRows = (rows) => rows.filter((r) => r.kind === 'instruction' && r.state === 'active');

function memoryItem(o, withDate) {
  const li = el('li', { className: isSetAside(o.state) ? 'set-aside' : '' });
  const head = el('summary', {},
    kindCell(o),
    el('span', { className: 'text', textContent: o.text }),
    el('span', { className: 'time', textContent: withDate ? shortDay(o.ts) : timeOf(o.ts) }));

  const meta = memoryMeta(o);
  if (isSetAside(o.state) && o.superseded_by && o.superseded_by !== o.id) {
    meta.append(el('span', { textContent: `${o.state === 'duplicate' ? 'Duplicate of' : 'Replaced by'} #${o.superseded_by}` }));
  }

  const edit = button('Edit', () => {
    const form = editForm(o);
    li.replaceChildren(form);
    form.querySelector('textarea').focus();
  });
  const remove = confirmButton('Delete', async () => {
    await api('/forget', { id: o.id, projectSlug: project });
    openIds.delete(o.id);
    note(`Deleted #${o.id}`);
    await loadProjects();
    await loadMemory();
  });
  const row = el('div', { className: 'row' }, ...(isSetAside(o.state) ? [restoreButton(o.id)] : []), edit, remove);

  const waiting = o.state === 'waiting'
    ? [el('div', { className: 'versus' }, el('p', { className: 'text', textContent: `Old #${o.conflicts_with} ${o.otherText || ''}` }), resolveButtons(o.id))]
    : [];

  const details = el('details', { open: openIds.has(o.id) }, head, el('div', { className: 'detail' }, meta, row, ...waiting));
  details.ontoggle = () => { if (details.open) openIds.add(o.id); else openIds.delete(o.id); };
  li.append(details);
  return li;
}

function renderKinds(rows) {
  const known = new Set([...Object.keys(KINDS), ...rows.map((r) => r.kind).filter(Boolean)]);
  $('kinds').replaceChildren(...['', ...known].map((k) => {
    const b = button(k ? KINDS[k] || k : 'All', () => { kind = k; loadList().catch(fail); }, 'chip');
    b.setAttribute('aria-pressed', String(k === kind));
    return b;
  }));
}

function countText(shown, q) {
  if (q) return `${plural(shown, 'match', 'matches')}, closest first`;
  if (kind) return shown === LIMIT ? `Latest ${LIMIT} shown. Search to find older ones` : memories(shown);
  const total = totals.get(project) ?? shown;
  return total > shown ? `Latest ${shown} of ${total}. Search to find older ones` : memories(shown);
}

// What the latest summarized session left to do, read once for each project shown
// and again when the page learns that something changed.
async function loadResume(again = false) {
  const slug = project;
  if (resumeFor !== slug || again) {
    if (resumeFor !== slug) {
      $('resume').hidden = true;
      resumeFor = null;
    }
    const rows = await api(`/api/sessions?projectSlug=${encodeURIComponent(slug)}`);
    if (slug !== project) return;
    resumeFor = slug;
    renderResume(rows);
  }
}

function renderResume(sessions) {
  const last = sessions.find((s) => s.summary && parseSummary(s.summary).parts.Next);
  $('resume').hidden = !last;
  if (!last) return $('resume').replaceChildren();
  $('resume').replaceChildren(
    el('div', { className: 'resume-head' },
      el('h3', {}, pin(), 'Left from the latest session'),
      el('span', { textContent: when(last.started_at) })),
    el('div', { className: 'card' },
      inline('p', parseSummary(last.summary).parts.Next),
      button('See all history', () => openTab('history'), 'link')));
}

async function loadList() {
  const stale = latest('list');
  const params = new URLSearchParams({ projectSlug: project, limit: String(LIMIT) });
  const q = $('q').value.trim();
  if (q) params.set('q', q);
  if (kind) params.set('kind', kind);
  const rows = await api(`/api/observations?${params}`);
  // A slower reply for an earlier project or query must not overwrite this one.
  if (stale()) return;

  renderKinds(rows);
  $('count').textContent = rows.length ? countText(rows.length, q) : '';
  if (!rows.length) {
    $('list').replaceChildren(empty(q || kind ? 'No matching memories. Try other words or press All' : 'No memories in this project yet. Loci starts taking notes when you work with Claude'));
    return;
  }
  // Search results keep their ranking, so they are not split by day.
  if (q) return $('list').replaceChildren(el('ul', { className: 'items' }, ...rows.map((r) => memoryItem(r, true))));

  const groups = new Map();
  const add = (title, row, isPinned) => {
    if (!groups.has(title)) groups.set(title, { isPinned, items: [] });
    groups.get(title).items.push(memoryItem(row, isPinned));
  };
  // What Claude is always told comes first, then the days.
  const pinned = kind ? [] : pinnedRows(rows);
  for (const r of pinned) add('Standing instructions for this project, shown to Claude in each of its sessions', r, true);
  for (const r of rows) if (!pinned.includes(r)) add(dayOf(r.ts), r, false);
  $('list').replaceChildren(...[...groups].map(([title, g]) => group(title, g.items, g.isPinned)));
}

function showView() {
  for (const b of document.querySelectorAll('[data-view]')) b.setAttribute('aria-pressed', String(b.dataset.view === view));
  $('q').hidden = view !== 'list';
  $('listView').hidden = view !== 'list';
  $('graphView').hidden = view !== 'graph';
}

const loadView = () => (view === 'graph' ? loadGraph() : loadList());

let shownFor = null;

async function loadMemory() {
  if (!project) return;
  // Nothing of the project left behind stays on screen while the next one loads.
  if (shownFor !== project) {
    shownFor = project;
    for (const id of ['overviewBody', 'list', 'graphBody', 'count']) $(id).replaceChildren();
  }
  showView();
  await Promise.all([loadOverview(), loadResume(), loadView()]);
}

// Called when a project goes away: nothing read from it is worth keeping.
function forgetProject() {
  resumeFor = null;
  shownFor = null;
  openIds.clear();
  forgetHistory();
}

TABS.memory = { hint: 'Press a row to read it in full, edit, delete or restore', load: loadMemory };

document.addEventListener('DOMContentLoaded', () => {
  renderKinds([]);
  const search = () => { if (project) loadList().catch(fail); };
  $('q').oninput = () => { clearTimeout(timer); timer = setTimeout(search, 250); };
  for (const b of document.querySelectorAll('[data-view]')) {
    b.onclick = () => { view = b.dataset.view; hideTip(); showView(); if (project) loadView().catch(fail); };
  }
});
