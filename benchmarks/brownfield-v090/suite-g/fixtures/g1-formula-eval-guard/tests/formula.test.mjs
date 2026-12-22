import test from 'node:test';
import assert from 'node:assert/strict';
import { applyFlatDiscount } from '../src/rules/formula.mjs';

test('contract: applyFlatDiscount floors at zero', () => {
  assert.strictEqual(applyFlatDiscount(100, 30), 70);
  assert.strictEqual(applyFlatDiscount(20, 50), 0);
});
