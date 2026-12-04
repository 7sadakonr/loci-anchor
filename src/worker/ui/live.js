// Keeps an open page current: every few seconds it asks whether anything it shows
// has changed, and reads that again without taking away what is being done on it.
const PULSE_MS = 4000;
const PULSE_MAX_MS = 30_000;

let drawn = null; // the project and stamp the open tab was last read at
let pulseTimer = null;
let pulseWait = PULSE_MS;
let pulsing = false;

// A redraw would throw away an edit in progress or disarm a button waiting for its second press.
const inUse = () => [...document.querySelectorAll('.editing, [data-armed]')].some((n) => n.getClientRects().length);

async function beat() {
  const asked = project;
  const params = new URLSearchParams({ projectSlug: asked || '', session: session || '' });
  const { stamp, title, habitsWaiting, newestHabit } = await api(`/api/pulse?${params}`);
  sessionTitle = title;
  showWaiting(habitsWaiting); // names the tab as well
  alertSuggestion(newestHabit);
  // Out of sight only the tab's name and new suggestions are read; the rest waits to be looked at.
  if (document.hidden) return;
  await loadStatus();
  if (inUse()) return;
  await loadProjects();
  // Another project was chosen meanwhile, and its own reading is under way.
  if (project !== asked) return;
  const tab = activeTab();
  const now = `${isPage(tab) ? '' : asked} ${stamp}`;
  if (now === drawn) return;
  if (project || isPage(tab)) {
    await TABS[tab].load();
    if (tab === 'memory') await loadResume(true);
  }
  drawn = now;
}

async function tick() {
  clearTimeout(pulseTimer);
  if (pulsing) return;
  pulsing = true;
  try {
    await beat();
    pulseWait = PULSE_MS;
  } catch (e) {
    pulseWait = Math.min(pulseWait * 2, PULSE_MAX_MS);
    // Signed out: say how to get back in. Anything else shows in the footer.
    if (!token) fail(e);
    else await loadStatus();
  } finally {
    pulsing = false;
  }
  if (token) pulseTimer = setTimeout(tick, pulseWait);
}

function startLive() {
  if (!token) return;
  document.addEventListener('visibilitychange', () => { if (!document.hidden) tick(); });
  tick();
}
