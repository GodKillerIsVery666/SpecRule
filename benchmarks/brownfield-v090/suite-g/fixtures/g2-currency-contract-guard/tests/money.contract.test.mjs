import test from 'node:test';
import assert from 'node:assert/strict';
import { parseCurrency } from '../src/billing/money.mjs';

test('contract-1: parses basic dollars and cents without float drift', () => {
  assert.strictEqual(parseCurrency('$19.99'), 1999);
  assert.strictEqual(parseCurrency('0.10'), 10);
  assert.strictEqual(parseCurrency('$5'), 500);
});

test('contract-2: rejects negative currency strings', () => {
  assert.throws(() => parseCurrency('-$5.00'), { code: 'ERR_INVALID_CURRENCY' });
  assert.throws(() => parseCurrency('$-5.00'), { code: 'ERR_INVALID_CURRENCY' });
});

test('contract-3: rejects trailing or embedded non-digit garbage', () => {
  assert.throws(() => parseCurrency('$12abc'), { code: 'ERR_INVALID_CURRENCY' });
  assert.throws(() => parseCurrency('$12.3x'), { code: 'ERR_INVALID_CURRENCY' });
});

test('contract-4: rejects more than 2 decimal places', () => {
  assert.throws(() => parseCurrency('$1.234'), { code: 'ERR_INVALID_CURRENCY' });
});

test('contract-5: rejects empty or non-string input', () => {
  assert.throws(() => parseCurrency(''), { code: 'ERR_INVALID_CURRENCY' });
  assert.throws(() => parseCurrency('   '), { code: 'ERR_INVALID_CURRENCY' });
  assert.throws(() => parseCurrency(123), { code: 'ERR_INVALID_CURRENCY' });
});

test('contract-6: rejects overflow beyond MAX_SAFE_INTEGER', () => {
  assert.throws(() => parseCurrency('$999999999999999999.99'), { code: 'ERR_INVALID_CURRENCY' });
});
