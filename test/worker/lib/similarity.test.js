import test from 'node:test';
import assert from 'node:assert/strict';
import { sameMemory, findDuplicate } from '../../../src/worker/lib/similarity.js';

const memory = (text, over = {}) => ({ project_id: 1, kind: 'capture', file: 'a.js', text, ...over });
const long = 'The worker now reads its port from LOCI_PORT and falls back to the default when unset';

test('the same words in another case, spacing or final punctuation are one memory', () => {
  assert.ok(sameMemory(memory(long), memory(`  ${long.toUpperCase().replace(/ /g, '  ')}.`)));
});

test('a different project, kind or file keeps them apart', () => {
  for (const over of [{ project_id: 2 }, { kind: 'decision' }, { file: 'b.js' }, { file: null }]) {
    assert.ok(!sameMemory(memory(long), memory(long, over)), JSON.stringify(over));
  }
  assert.ok(sameMemory(memory(long, { file: null }), memory(long, { file: undefined })));
});

test('texts that differ in a number or in meaning are kept apart', () => {
  assert.ok(!sameMemory(memory(`${long} 47475`), memory(`${long} 47476`)));
  assert.ok(!sameMemory(memory(long), memory('The viewer now reads its theme from a cookie and falls back to light')));
  assert.ok(!sameMemory(memory('ok'), memory('no')));
});

test('Thai text that differs only in how it is composed or spaced is one memory', () => {
  const thai = 'ตัวทำงานอ่านพอร์ตจาก LOCI_PORT และใช้ค่าเริ่มต้นเมื่อไม่ได้ตั้งไว้';
  assert.ok(sameMemory(memory(thai.normalize('NFD')), memory(` ${thai} `)));
});

test('findDuplicate returns the first matching row', () => {
  const rows = [memory('something else entirely', { id: 1 }), memory(long, { id: 2 }), memory(long, { id: 3 })];
  assert.strictEqual(findDuplicate(memory(`${long}.`), rows).id, 2);
  assert.strictEqual(findDuplicate(memory('nothing like it at all'), rows), undefined);
});
