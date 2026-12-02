import test from 'node:test';
import assert from 'node:assert/strict';
import { promptForLearning, redactSecrets, isStandingInstruction } from '../../../src/hooks/lib/learning-filter.js';

test('ordinary messages are kept, including slash commands', () => {
  assert.strictEqual(promptForLearning('  plan ก่อนแล้วค่อย implement  '), 'plan ก่อนแล้วค่อย implement');
  assert.strictEqual(promptForLearning('/plan add search'), '/plan add search');
});

for (const message of [
  '<task-notification>\n<task-id>x</task-id>\n</task-notification>',
  '<cross-session-message from="a">do it</cross-session-message>',
  '<system-reminder>hi</system-reminder>',
  '',
  '   ',
  undefined,
]) {
  test(`automatic or empty message ${JSON.stringify(message)?.slice(0, 30)} is not learned from`, () => {
    assert.strictEqual(promptForLearning(message), null);
  });
}

test('pasted and private blocks are removed, even when never closed', () => {
  assert.strictEqual(
    promptForLearning('look <pasted_content id="1">\nSECRET LOG\n</pasted_content id="1"> now <private>x</private>'),
    'look  now'
  );
  assert.strictEqual(promptForLearning('keep this <private>never closed'), 'keep this');
  assert.strictEqual(promptForLearning('<pasted_content id="1">only paste</pasted_content id="1">'), null);
});

for (const secret of [
  'sk-ant-api03-abcdefghijklmnop1234',
  'ghp_abcdefghijklmnopqrstuvwxyz0123456789',
  'AKIAIOSFODNN7EXAMPLE',
  'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.dBjftJeZ4CVPmB92K27uhbUJU1p1r',
  'password=hunter2',
  'API_KEY: abc123',
  'Authorization: Bearer abcdef1234567890abcdef',
  'a8F3kQ9zLm2Xc7Vb5Nn1Pq4Rs6Tu0WyZa8F3kQ9z',
]) {
  test(`secrets are redacted: ${secret.slice(0, 16)}`, () => {
    const out = redactSecrets(`use ${secret} please`);
    const value = secret.split(/[=:] ?| /).at(-1);
    assert.ok(out.includes('[redacted]') && !out.includes(value), out);
  });
}

test('long paths and ordinary words survive redaction', () => {
  const text = 'fix src/hooks/lib/install-rules-file.js and handleUserPromptSubmitWithoutThrowing';
  assert.strictEqual(redactSecrets(text), text);
});

test('messages are cut at 1,000 characters', () => {
  assert.strictEqual(promptForLearning('ก '.repeat(900)).length <= 1000, true);
});

test('standing instructions are recognised in Thai and English, one-off requests are not', () => {
  for (const text of ['ต่อไปนี้เขียน PR เป็นภาษาไทยทุกครั้ง', 'จำไว้ว่าต้อง plan ก่อน', 'always run the tests first', 'From now on answer in Thai']) {
    assert.strictEqual(isStandingInstruction(text), true, text);
  }
  for (const text of ['เปิด PR ให้หน่อย', 'fix the login bug', '', null]) {
    assert.strictEqual(isStandingInstruction(text), false, String(text));
  }
});
