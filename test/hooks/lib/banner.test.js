import test from 'node:test';
import assert from 'node:assert/strict';
import { renderBanner, BANNER_CHAR_BUDGET } from '../../../src/hooks/lib/banner.js';

test('groups by file, falls back to General, and picks the right glyph', () => {
  const { systemMessage } = renderBanner([
    { id: 41, file: 'src/auth.ts', ts: '2026-11-28T09:12:00+07:00', kind: 'capture', status: 'open', source: 'direct', text: 'a', plan_ref: null },
    { id: 42, file: 'src/auth.ts', ts: '2026-11-28T09:15:00+07:00', kind: 'capture', status: 'resolved', source: 'direct', text: 'b', plan_ref: null },
    { id: 43, file: null, ts: '2026-11-28T09:20:00+07:00', kind: 'decision', status: 'resolved', source: 'direct', text: 'c', plan_ref: null },
  ]);
  assert.ok(systemMessage.includes('src/auth.ts'));
  assert.ok(systemMessage.includes('General'));
  assert.ok(systemMessage.includes('#41') && systemMessage.includes('○'));
  assert.ok(systemMessage.includes('#42') && systemMessage.includes('●'));
  assert.ok(systemMessage.includes('#43') && systemMessage.includes('◆'));
});

test('systemMessage carries the spec\'s header: title, RULES-AND-TOOLS pointer, and date', () => {
  const { systemMessage } = renderBanner([], { now: new Date('2026-11-28T09:00:00+07:00') });
  assert.ok(systemMessage.includes('Loci Anchor'));
  assert.ok(systemMessage.includes('Access Loci Rules + Tools: ~/.loci/RULES-AND-TOOLS.md'));
  assert.ok(systemMessage.includes('Nov 28, 2026'));
});

test('additionalContext includes recent session summaries ahead of the raw observations, when given any', () => {
  const { additionalContext } = renderBanner([], {
    recentSessions: [
      { id: 's2', endedAt: '2026-11-28T10:30:00Z', summary: 'Second session: fixed the CSRF bug.' },
      { id: 's1', endedAt: '2026-11-28T09:30:00Z', summary: 'First session: set up auth.' },
    ],
  });
  assert.ok(additionalContext.includes('Second session: fixed the CSRF bug.'));
  assert.ok(additionalContext.includes('First session: set up auth.'));
  assert.ok(
    additionalContext.indexOf('Second session') < additionalContext.indexOf('First session'),
    'most recent summary should come first'
  );
});

test('an empty observation list renders a minimal, non-throwing banner', () => {
  const { systemMessage, additionalContext } = renderBanner([]);
  assert.strictEqual(typeof systemMessage, 'string');
  assert.strictEqual(typeof additionalContext, 'string');
});

test('systemMessage stays within BANNER_CHAR_BUDGET even with many observations', () => {
  const many = Array.from({ length: 500 }, (_, i) => ({
    id: i, file: 'f.ts', ts: '2026-11-28T09:00:00+07:00', kind: 'capture', status: 'open', source: 'direct', text: 'x'.repeat(50), plan_ref: null,
  }));
  const { systemMessage } = renderBanner(many);
  assert.ok(systemMessage.length <= BANNER_CHAR_BUDGET + 200); // + room for the truncation note
});
