// The sidebar: repositories by name, folders as they sit on disk, and deleting one.
const isHome = (row) => /^Users-[^-]+$/.test(row.slug) || /^\/(Users|home)\/[^/]+$/.test(folderOf(row));
const folderOf = (row) => (row.path || '').replace(/\\/g, '/').replace(/(.)\/+$/, '$1');
const isRepo = (row) => Boolean(row.gitRemote) || row.slug.startsWith('github.com-');
const isScratch = (row) => /scratch-workspaces-.*scratch-\d{4}-\d{2}-\d{2}/.test(row.slug);

function repoName(row) {
  const fromRemote = (row.gitRemote || '').replace(/\/+$/, '').replace(/\.git$/, '').split(/[/:]/).pop();
  return fromRemote || row.slug.replace(/^github\.com-/, '');
}

function rootName(row) {
  if (isHome(row)) return 'Home folder';
  return folderOf(row).replace(/^\/(Users|home)\/[^/]+(?=\/)/, '~') || projectName(row.slug).name;
}

// A folder goes under the nearest listed folder that holds it. The home folder
// holds everything, so it is never used as a parent.
function projectTree(rows) {
  const tree = { repos: [], folders: [], scratch: [] };
  const nodes = [];
  for (const row of rows) {
    if (isRepo(row)) tree.repos.push({ row, label: repoName(row) });
    else if (isScratch(row)) tree.scratch.push({ row, label: projectName(row.slug).name });
    else nodes.push({ row, path: folderOf(row), children: [] });
  }
  const holders = nodes.filter((n) => n.path && !isHome(n.row)).sort((a, b) => b.path.length - a.path.length);
  for (const node of nodes) {
    const parent = node.path && holders.find((h) => node.path.startsWith(`${h.path}/`));
    node.label = parent ? node.path.slice(parent.path.length + 1) : rootName(node.row);
    (parent ? parent.children : tree.folders).push(node);
  }
  return tree;
}

// A project is marked only while it is what the page shows: the habits are nobody's.
const markedProject = () => (activeTab() === 'habits' ? null : project);

function markProjects() {
  for (const b of $('projects').querySelectorAll('button')) {
    const on = b.dataset.slug === markedProject();
    b.classList.toggle('on', on);
    b.ariaCurrent = on ? 'page' : null;
  }
}

function projectItem({ row, label, children = [] }) {
  const last = row.lastMemoryAt ? `Last memory: ${dayOf(row.lastMemoryAt)}` : 'Empty';
  const b = el('button', { type: 'button', className: row.slug === markedProject() ? 'on' : '', title: `${row.path || row.slug}\n${last}` },
    // Folder and repository names are set in mono; words are not paths.
    el('span', { textContent: label, className: isHome(row) ? 'plain' : '' }),
    el('small', { textContent: String(row.observations), ariaLabel: memories(row.observations) }));
  b.dataset.slug = row.slug;
  b.onclick = () => {
    project = row.slug;
    openTab(projectTab);
  };
  const li = el('li', {}, b);
  if (children.length) li.append(el('ul', {}, ...children.map(projectItem)));
  return li;
}

let scratchOpen = false;

let listShown = null;

function drawProjects(rows) {
  // The list is read every few seconds; redrawing it unchanged would lose the keyboard's place.
  const shown = JSON.stringify(rows.map((r) => [r.slug, r.path, r.gitRemote, r.observations, r.lastMemoryAt && dayOf(r.lastMemoryAt)]));
  if (shown === listShown) return;
  listShown = shown;
  const tree = projectTree(rows);
  const list = (nodes) => el('ul', {}, ...nodes.map(projectItem));
  const parts = [];
  if (tree.repos.length) parts.push(el('li', {}, el('h2', { className: 'label', textContent: 'Repos' }), list(tree.repos)));
  if (tree.folders.length) parts.push(el('li', {}, el('h2', { className: 'label', textContent: 'Folders' }), list(tree.folders)));
  if (tree.scratch.length) {
    const holds = tree.scratch.some((n) => n.row.slug === project);
    const fold = el('details', { className: 'scratch', open: scratchOpen || holds },
      el('summary', { textContent: `Scratch spaces ${tree.scratch.length}` }), list(tree.scratch));
    fold.ontoggle = () => { scratchOpen = fold.open; };
    parts.push(el('li', {}, fold));
  }
  $('projects').replaceChildren(...parts);
}

// The project called `slug`, or for a plain folder with none of its own, the
// nearest folder project holding `dir`, which is where the worker files its memories.
function pickProject(rows, slug, dir) {
  if (rows.some((row) => row.slug === slug)) return slug;
  if (!dir) return null;
  const inside = folderOf({ path: dir });
  const holders = rows.filter((row) => !isRepo(row) && !isHome(row) && folderOf(row) && inside.startsWith(`${folderOf(row)}/`));
  return holders.sort((a, b) => folderOf(b).length - folderOf(a).length)[0]?.slug ?? null;
}

async function loadProjects() {
  const rows = await api('/api/projects');
  totals = new Map(rows.map((p) => [p.slug, p.observations]));
  const first = !listed;
  listed = true;
  const asked = wanted;
  wanted = null;
  if (asked) {
    project = pickProject(rows, asked.slug, asked.dir);
    if (!project) note(`No memories for ${projectName(asked.slug).name} yet`);
  }
  const moved = !totals.has(project);
  if (moved) project = rows.length ? rows[0].slug : null;
  showAddress(project);
  drawProjects(rows);
  showHeader();
  if (first || moved) refresh();
}

function removeNote(name, result) {
  if (!result.deleted) return `Project ${name} was not found`;
  return `Deleted project ${name} and ${memories(result.observations)}. It will come back if a session is still open in that folder`;
}

async function removeProject(slug) {
  const { name } = projectName(slug);
  const result = await api('/project/delete', { projectSlug: slug });
  note(removeNote(name, result));
  if (project === slug) project = null;
  forgetProject();
  await loadProjects();
}

// The button sits in one place for every project, so the second click is told which one.
const armedDelete = (slug, count) => `Press again to delete ${projectName(slug).name} and ${memories(count)}`;

let actionsFor;

// Rebuilt only when what it would delete changes, so an armed button stays armed.
function showActions(slug) {
  const key = slug ? `${slug} ${totals.get(slug) ?? 0}` : '';
  if (key === actionsFor) return;
  actionsFor = key;
  if (!slug) return $('actions').replaceChildren();
  $('actions').replaceChildren(confirmButton('Delete project', () => removeProject(slug), armedDelete(slug, totals.get(slug) ?? 0)));
}
