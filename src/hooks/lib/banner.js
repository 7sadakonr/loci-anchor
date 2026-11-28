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

/**
 * Renders the grouped, glyph-annotated banner for SessionStart: a short
 * `systemMessage` for the terminal and a fuller (but still capped)
 * `additionalContext` for the model.
 */
export function renderBanner(observations) {
  const body = observations.length > 0 ? renderGroups(observations) : '(no prior observations yet)';
  return {
    systemMessage: truncateToBudget(body, BANNER_CHAR_BUDGET),
    additionalContext: truncateToBudget(body, ADDITIONAL_CONTEXT_BUDGET),
  };
}
