import test from 'node:test';
import assert from 'node:assert/strict';
import { calculateSubtotal } from '../src/pricing.mjs';
import { CheckoutService } from '../src/checkout.mjs';

test('contract: calculateSubtotal sums integer cents accurately', () => {
  assert.strictEqual(
    calculateSubtotal([
      { sku: 'A', qty: 2, unitPriceCents: 350 },
      { sku: 'B', qty: 1, unitPriceCents: 500 }
    ]),
    1200
  );
});

test('contract: basic checkout without coupon computes subtotal and tax', () => {
  const svc = new CheckoutService();
  const receipt = svc.checkout(
    {
      orderId: 'ord-base-1',
      taxRateBps: 1000,
      items: [{ sku: 'A', qty: 2, unitPriceCents: 500 }]
    },
    'idem-base-1'
  );
  assert.strictEqual(receipt.subtotalCents, 1000);
  assert.strictEqual(receipt.discountCents, 0);
  assert.strictEqual(receipt.totalTaxCents, 100);
  assert.strictEqual(receipt.totalPaidCents, 1100);
});

test('contract: invalid empty items rejected with ERR_INVALID_INPUT', () => {
  const svc = new CheckoutService();
  assert.throws(
    () => svc.checkout({ orderId: 'ord-bad', taxRateBps: 0, items: [] }, 'idem-bad'),
    { code: 'ERR_INVALID_INPUT' }
  );
});
