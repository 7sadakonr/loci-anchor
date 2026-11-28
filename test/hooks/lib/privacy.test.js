import test from 'node:test';
import assert from 'node:assert/strict';
import { stripPrivate } from '../../../src/hooks/lib/privacy.js';

test('removes a single private span', () => {
  assert.strictEqual(
    stripPrivate('keep this <private>secret token xyz</private> keep this too'),
    'keep this  keep this too'
  );
});

test('removes multiple spans and leaves text with no private tags untouched', () => {
  assert.strictEqual(stripPrivate('a <private>1</private> b <private>2</private> c'), 'a  b  c');
  assert.strictEqual(stripPrivate('nothing private here'), 'nothing private here');
});
