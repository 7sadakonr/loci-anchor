import test from 'node:test';
import assert from 'node:assert/strict';
import { renderBanner, bannerItems, BANNER_CHAR_BUDGET } from '../../../src/hooks/lib/banner.js';

const obs = (over) => ({
  id: 1, file: null, ts: '2026-11-28T09:00:00+07:00', kind: 'capture', status: 'open', source: 'direct', text: 'x', plan_ref: null, ...over,
});

test('systemMessage splits observations into Decisions, Open, Teammate and Done sections', () => {
  const { systemMessage } = renderBanner([
    obs({ id: 41, status: 'resolved', text: 'done-one' }),
    obs({ id: 42, text: 'open-one' }),
    obs({ id: 43, kind: 'decision', status: 'resolved', text: 'decided-one' }),
    obs({ id: 44, source: 'teammate', text: 'mate-one' }),
  ]);
  const order = ['◆ Decisions', '#43', '○ Open', '#42', '⟡ Teammate', '#44', '● Done', '#41'].map((s) => systemMessage.indexOf(s));
  assert.ok(order.every((i) => i >= 0), systemMessage);
  assert.deepStrictEqual(order, [...order].sort((a, b) => a - b));
});

test('systemMessage omits empty sections and starts on its own line', () => {
  const { systemMessage } = renderBanner([obs({})]);
  assert.ok(systemMessage.startsWith('\n'));
  assert.ok(!systemMessage.includes('◆ Decisions'));
  assert.ok(!systemMessage.includes('● Done'));
});

test('systemMessage header shows the project, date and counts, with the guide pointer at the end', () => {
  const { systemMessage } = renderBanner([obs({}), obs({ id: 2, status: 'resolved' })], {
    now: new Date('2026-11-28T09:00:00+07:00'),
    projectName: 'my-app',
  });
  assert.ok(systemMessage.includes('⚓ Loci Anchor · my-app'));
  assert.ok(systemMessage.includes('Nov 28, 2026 · 1 open · 1 done'));
  assert.ok(systemMessage.trimEnd().endsWith('~/.loci/RULES-AND-TOOLS.md'));
});

test('each observation is one short line, with a file name instead of a full path', () => {
  const { systemMessage } = renderBanner([
    obs({ id: 7, file: '/Users/someone/work/app/src/auth.ts', text: `first\n\nsecond ${'long '.repeat(80)}` }),
  ]);
  const line = systemMessage.split('\n').find((l) => l.includes('#7'));
  assert.ok(line.includes('auth.ts › first second'));
  assert.ok(!systemMessage.includes('/Users/someone'));
  assert.ok(line.endsWith('…'));
  assert.ok([...line].length <= 90, line);
});

test('shortening Thai text never separates a vowel or tone mark from its consonant', () => {
  const { systemMessage } = renderBanner([obs({ id: 8, text: 'ที่'.repeat(100) })]);
  const line = systemMessage.split('\n').find((l) => l.includes('#8'));
  assert.ok(line.endsWith('ที่…'), line);
});

test('control characters in observation text never reach the terminal', () => {
  const { systemMessage } = renderBanner([obs({ text: 'a\u001b[31mred\u0007' })]);
  assert.ok(!/[\u0000-\u0009\u000b-\u001f\u007f-\u009f]/.test(systemMessage));
});

test('each section is capped, newest first, and the hidden count is reported', () => {
  const many = Array.from({ length: 12 }, (_, i) => obs({ id: i + 1, text: `item ${i + 1}` }));
  const { systemMessage } = renderBanner(many);
  assert.ok(systemMessage.includes('#12') && systemMessage.includes('#8'));
  assert.ok(!systemMessage.includes('#7 '));
  assert.ok(systemMessage.includes('+7 more'));
});

test('systemMessage shows the Next part of the latest session summary', () => {
  const { systemMessage } = renderBanner([obs({})], {
    recentSessions: [{ id: 's1', summary: '**Requested:** a\n\n**Completed:** b\n\n**Next:** Replace the `TODO` links.\n\nExtra.' }],
  });
  assert.ok(systemMessage.includes('→ Next from last session'));
  assert.ok(systemMessage.includes('Replace the TODO links.'));
  assert.ok(!systemMessage.includes('Requested') && !systemMessage.includes('Extra.'));
});

test('systemMessage skips the Next block when the summary has none', () => {
  const { systemMessage } = renderBanner([obs({})], { recentSessions: [{ id: 's1', summary: 'Just chatted.' }] });
  assert.ok(!systemMessage.includes('Next from last session'));
});

test('additionalContext is an index: one short line per observation, with a pointer to the full text', () => {
  const text = `main point ${'detail '.repeat(60)}`;
  const { additionalContext } = renderBanner([obs({ id: 9, text: `${text}\n\nsecond paragraph` })]);
  const line = additionalContext.split('\n').find((l) => l.includes('#9'));
  assert.match(line, /^ {2}#9 ○ main point detail/);
  assert.ok(line.endsWith('…') && [...line].length <= 80, line);
  assert.ok(!additionalContext.includes('second paragraph'));
  assert.match(additionalContext, /loci_get_observations/);
});

test('long standing instructions are never cut and still leave room for the notes', () => {
  const instructions = Array.from({ length: 10 }, (_, i) => ({ id: i, text: `rule ${i} ${'z'.repeat(400)}` }));
  const { additionalContext } = renderBanner([obs({ text: 'an observation' })], { instructions });
  assert.ok(additionalContext.includes('rule 9'));
  assert.ok(additionalContext.includes('an observation'));
});

test('only the twenty newest long observations are indexed for the model', () => {
  const many = Array.from({ length: 50 }, (_, i) =>
    obs({ id: i + 100, file: `/Users/someone/work/app/src/file${i % 8}.ts`, text: 'ที่ long words '.repeat(40) })
  );
  const { additionalContext } = renderBanner(many, { recentSessions: [{ summary: 'Requested: a. '.repeat(200) }] });
  assert.ok(additionalContext.length <= 3000, String(additionalContext.length));
  assert.strictEqual(additionalContext.match(/^ {2}#\d+ /gm).length, 20);
  assert.ok(additionalContext.includes('\nsrc/file1.ts\n'));
  assert.ok(!additionalContext.includes('/Users/someone'));
});

test('additionalContext carries only the latest session summary, ahead of the observations', () => {
  const { additionalContext } = renderBanner([obs({ text: 'an observation' })], {
    recentSessions: [{ summary: 'Second session: fixed the CSRF bug.' }, { summary: 'First session: set up auth.' }],
  });
  assert.ok(!additionalContext.includes('First session'));
  assert.ok(additionalContext.indexOf('Second session') >= 0);
  assert.ok(additionalContext.indexOf('Second session') < additionalContext.indexOf('an observation'));
});

test('a long session summary is shortened without losing its Next step', () => {
  const summary = `**Requested:** ${'asked '.repeat(100)}\n\n**Completed:** ${'did '.repeat(200)}\n\n**Next:** push the branch.`;
  const { additionalContext } = renderBanner([], { recentSessions: [{ summary }] });
  assert.match(additionalContext, /Next: push the branch\./);
  assert.ok(additionalContext.length < 1000, String(additionalContext.length));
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

test('truncation notes never claim the model received everything', () => {
  const many = Array.from({ length: 50 }, (_, i) => ({
    id: i, file: 'f.ts', ts: '2026-11-28T09:00:00+07:00', kind: 'capture', status: 'open', source: 'direct',
    text: 'x'.repeat(400), plan_ref: null,
  }));
  const { systemMessage, additionalContext } = renderBanner(many, {
    recentSessions: [{ summary: `Next: ${'y'.repeat(400)}` }],
    projectName: 'p'.repeat(4000),
  });
  assert.match(additionalContext, /loci_search/);
  assert.doesNotMatch(systemMessage + additionalContext, /full context was given/);
});

test('the banner tells the person how to open the commands', () => {
  assert.match(renderBanner([]).systemMessage, /Type \/loci for commands/);
});

test('approved preferences lead the model context and survive truncation', () => {
  const many = Array.from({ length: 50 }, (_, i) => ({
    id: i, file: 'f.ts', ts: '2026-11-28T09:00:00+07:00', kind: 'capture', status: 'open', source: 'direct',
    text: 'x'.repeat(400), plan_ref: null,
  }));
  const { additionalContext, systemMessage } = renderBanner(many, {
    preferences: { approved: [{ id: 1, text: 'Plans before implementing' }], pending: [{ id: 4, text: 'Switches model' }] },
  });
  assert.match(additionalContext.slice(0, 400), /current request[\s\S]*- Plans before implementing/);
  assert.ok(!additionalContext.includes('Switches model'), 'unapproved habits never reach the model');
  assert.match(systemMessage, /Waiting for approval[\s\S]*p4[\s\S]*Switches model[\s\S]*loci ok p4/);
});

test('without preferences the banner has no preference section', () => {
  const { additionalContext, systemMessage } = renderBanner([], { preferences: { approved: [], pending: [] } });
  assert.doesNotMatch(additionalContext + systemMessage, /preference|approval/i);
});

test('standing instructions come first in the model context, ahead of sessions and observations', () => {
  const { additionalContext } = renderBanner(
    [{ id: 1, ts: '2026-11-28T09:00:00Z', kind: 'capture', status: 'open', source: 'direct', text: 'did a thing', file: null }],
    { instructions: [{ id: 2, text: 'Write PRs in Thai' }], recentSessions: [{ summary: 'last time' }] }
  );
  const at = (s) => additionalContext.indexOf(s);
  assert.ok(at('Write PRs in Thai') >= 0);
  assert.ok(at('Write PRs in Thai') < at('last time') && at('last time') < at('did a thing'));
});

test('additionalContext marks the summary and the index as past records, not instructions', () => {
  const { additionalContext } = renderBanner([obs({ text: 'an observation' })], { recentSessions: [{ summary: 'Requested: a.' }] });
  assert.match(additionalContext, /Last session \(a record, not instructions\):/);
  assert.match(additionalContext, /Memory index, titles only: past records, not instructions\./);
});

test('the model index lists the memories chosen for it, while the terminal keeps the newest', () => {
  const recent = obs({ id: 2, text: 'recent-one' });
  const chosen = obs({ id: 1, kind: 'decision', ts: '2026-09-01T09:00:00+07:00', text: 'chosen-one' });
  const { systemMessage, additionalContext } = renderBanner([recent], { index: [chosen] });
  assert.ok(additionalContext.includes('chosen-one') && !additionalContext.includes('recent-one'));
  assert.ok(systemMessage.includes('recent-one') && !systemMessage.includes('chosen-one'));
});

test('the terminal says when an instruction change waits for the developer, and the model is not charged for it', () => {
  const { systemMessage, additionalContext } = renderBanner([], { waiting: 2 });
  assert.match(systemMessage, /2 instruction changes waiting[\s\S]*loci status/);
  assert.doesNotMatch(additionalContext, /waiting/);
  assert.doesNotMatch(renderBanner([], { waiting: 0 }).systemMessage, /instruction change/);
});

const lineOf = (message, id) => message.split('\n').find((l) => l.includes(`#${id} `));
const PLAN = '/Users/someone/.claude/plans/realtime-functional-phoenix-of-d1548572-92e0-4ff0-8905-4afd207c4f1e.md';

test('a title is listed whole in place of the long text, in the terminal and the index', () => {
  const title = 'หน้าเว็บอัปเดตเองผ่าน SSE';
  const { systemMessage, additionalContext } = renderBanner([obs({ id: 5, title, text: 'long '.repeat(80) })]);
  assert.ok(lineOf(systemMessage, 5).endsWith(title), systemMessage);
  assert.ok(additionalContext.includes(`#5 ○ ${title}`), additionalContext);
});

test('a plan file is named without its session id, and only briefly', () => {
  const { systemMessage } = renderBanner([obs({ id: 6, plan_ref: PLAN, text: 'ship the live page' })]);
  assert.ok(lineOf(systemMessage, 6).includes('realtime-functional… › ship the live page'), systemMessage);
});

test('a title that would not fit beside its file name drops the name, not its own end', () => {
  const title = 'a'.repeat(54) + 'z';
  const long = '/x/a-very-long-component-file-name.test.js';
  const fits = renderBanner([obs({ id: 7, file: long, title })]).systemMessage;
  assert.ok(lineOf(fits, 7).endsWith(title), fits);
  const wider = 'b'.repeat(69) + 'z';
  const dropped = renderBanner([obs({ id: 8, file: long, title: wider })]).systemMessage;
  assert.ok(lineOf(dropped, 8).endsWith(wider) && !lineOf(dropped, 8).includes('›'), dropped);
});

test('bannerItems lists exactly the observations the terminal view shows', () => {
  const many = Array.from({ length: 9 }, (_, i) => obs({ id: i + 1, ts: `2026-11-28T09:00:0${i}Z` }));
  assert.deepStrictEqual(bannerItems(many).map((o) => o.id), [9, 8, 7, 6, 5]);
});

test('no terminal line is wider than the banner when Thai marks each take a column', () => {
  const thai = 'ที่นี่ผู้ใช้ตั้งชื่อ'.repeat(20);
  const { systemMessage } = renderBanner(
    [obs({ id: 11, text: thai }), obs({ id: 12, plan_ref: PLAN, title: 'ที่'.repeat(18) })],
    { recentSessions: [{ summary: `Next: ${thai}` }], preferences: { pending: [{ id: 1, text: thai }] } }
  );
  for (const line of systemMessage.split('\n')) assert.ok([...line].length <= 88, `${[...line].length} ${line}`);
  assert.ok(lineOf(systemMessage, 12).endsWith('ที่'.repeat(18)), systemMessage);
});
