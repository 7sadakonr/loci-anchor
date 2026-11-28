import test from 'node:test';
import assert from 'node:assert/strict';
import { isInternalInvocation, LOCI_INTERNAL_ENV_VAR } from '../../../src/hooks/lib/internal-guard.js';

test('isInternalInvocation is false for a normal environment', () => {
  assert.strictEqual(isInternalInvocation({}), false);
});

test('isInternalInvocation is true when LOCI_INTERNAL=1 is set', () => {
  assert.strictEqual(isInternalInvocation({ [LOCI_INTERNAL_ENV_VAR]: '1' }), true);
});
