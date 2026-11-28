export const BANNER_CHAR_BUDGET = 3000;
const ADDITIONAL_CONTEXT_BUDGET = 10_000;
const TRUNCATION_NOTE = '\n…(truncated for display; full context was given to the model)';

function glyphFor(obs) {
  // kind/source take priority over plain status when more than one applies.
  if (obs.kind === 'decision') return '◆';
  if (obs.source === 'teammate') return '⟡';
  return obs.status === 'resolved' ? '●' : '○';
}

function bucketKey(obs) {
  if (obs.plan_ref) return obs.plan_ref;
  if (obs.file) return obs.file;
  return 'General';
}

function formatTime(ts) {
  try {
    const d = new Date(ts);
    return d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
  } catch {
    return ts;
  }
}

function groupByBucket(observations) {
  const groups = new Map();
  for (const obs of observations) {
    const key = bucketKey(obs);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(obs);
  }
  // newest-first within each group
  for (const list of groups.values()) {
    list.sort((a, b) => (a.ts < b.ts ? 1 : a.ts > b.ts ? -1 : 0));
  }
  return groups;
}

function renderGroups(observations) {
  const groups = groupByBucket(observations);
  const lines = [];
  for (const [bucket, obs] of groups) {
    lines.push(bucket);
    for (const o of obs) {
      lines.push(`  #${o.id}  ${formatTime(o.ts)}  ${glyphFor(o)}  ${o.text}`);
    }
    lines.push('');
  }
  return lines.join('\n').trimEnd();
}

function truncateToBudget(text, budget) {
  if (text.length <= budget) return text;
  return text.slice(0, budget - TRUNCATION_NOTE.length) + TRUNCATION_NOTE;
}

function formatDate(date) {
  return date.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}

// Matches the header the real claude-mem banner shows (title, a pointer to
// its rules/tools reference, and the date), as captured in the spec's own
// screenshot-derived format.
function renderHeader(now) {
  return ['Loci Anchor', '', 'Access Loci Rules + Tools: ~/.loci/RULES-AND-TOOLS.md', '', formatDate(now), ''].join('\n');
}

function renderRecentSessions(recentSessions) {
  if (!recentSessions || recentSessions.length === 0) return '';
  const lines = ['Recent sessions:'];
  for (const s of recentSessions) {
    lines.push(`- ${s.summary}`);
  }
  return `${lines.join('\n')}\n\n`;
}

/**
 * Renders the grouped, glyph-annotated banner for SessionStart: a short
 * `systemMessage` for the terminal and a fuller (but still capped)
 * `additionalContext` for the model. `opts.recentSessions` (newest first,
 * from /context's sessions.summary rows) is folded into additionalContext
 * only — the model-facing half the spec calls "recent entries + session
 * summaries" — ahead of the raw observation groups, so a returning session
 * sees what happened last time instead of just an unordered observation list.
 */
export function renderBanner(observations, opts = {}) {
  const now = opts.now || new Date();
  const body = observations.length > 0 ? renderGroups(observations) : '(no prior observations yet)';
  const withHeader = renderHeader(now) + body;
  const withSessions = renderRecentSessions(opts.recentSessions) + body;
  return {
    systemMessage: truncateToBudget(withHeader, BANNER_CHAR_BUDGET),
    additionalContext: truncateToBudget(withSessions, ADDITIONAL_CONTEXT_BUDGET),
  };
}
