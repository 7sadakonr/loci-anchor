import test from 'node:test';
import assert from 'node:assert/strict';
import { queryTerms, rankObservations } from '../../src/worker/lib/search-terms.js';

const obs = (id, text, extra = {}) => ({ id, text, file: null, keywords: '', ts: `2026-11-${10 + id}`, ...extra });
const ids = (query, rows) => rankObservations(query, rows).map((o) => o.id);

test('queryTerms splits unspaced Thai into words and drops filler words', () => {
  const terms = queryTerms('ทำระบบล็อกอินไปแล้ว');
  assert.ok(terms.includes('ล็อกอิน'));
  assert.ok(!terms.includes('ไป') && !terms.includes('แล้ว'));
});

test('queryTerms drops English filler words and repeats', () => {
  assert.deepStrictEqual(queryTerms('the Login of the login'), ['login']);
});

test('an unspaced Thai query finds an English memory through its keywords', () => {
  const rows = [
    obs(1, 'README install instructions simplified', { keywords: 'ติดตั้ง คำสั่ง install command' }),
    obs(2, 'Fixed a color bug', { keywords: 'สี color' }),
  ];
  assert.deepStrictEqual(ids('แก้คำสั่งติดตั้ง', rows), [1]);
});

test('mixed Thai and English queries and plain English queries both work', () => {
  const rows = [obs(1, 'Changed the default branch to master', { keywords: 'ย้าย สาขา' }), obs(2, 'unrelated')];
  assert.deepStrictEqual(ids('ย้าย branch', rows), [1]);
  assert.deepStrictEqual(ids('default branch', rows), [1]);
});

test('text and file path are searched, so memories without keywords are still found', () => {
  const rows = [obs(1, 'x', { file: 'src/worker/compress.js', keywords: null }), obs(2, 'handleSessionStart refactor')];
  assert.deepStrictEqual(ids('compress', rows), [1]);
  assert.deepStrictEqual(ids('session', rows), [2]);
});

test('a short English word only matches the start of a word', () => {
  const rows = [obs(1, 'collected user feedback'), obs(2, 'moved the db file')];
  assert.deepStrictEqual(ids('db', rows), [2]);
});

test('a query made only of filler words matches nothing', () => {
  assert.deepStrictEqual(ids('ที่ ของ the', [obs(1, 'the thing ของ ที่')]), []);
});

test('ranking: more matched words first, then adjacent words, then newer', () => {
  const rows = [
    obs(1, 'install notes'),
    obs(2, 'command to install it'),
    obs(3, 'the install command'),
    obs(4, 'install notes again'),
  ];
  assert.deepStrictEqual(ids('install command', rows), [3, 2, 4, 1]);
});

test('Unicode forms are normalized on both sides', () => {
  const rows = [obs(1, 'café settings')];
  assert.deepStrictEqual(ids('café', rows), [1]);
});
