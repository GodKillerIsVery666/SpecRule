import assert from 'node:assert/strict';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const repoDir = process.argv[2];
const round = Number(process.argv[3] || '1');
const checkoutMod = await import(pathToFileURL(path.join(repoDir, 'src', 'checkout.mjs')).href);
const pricingMod = await import(pathToFileURL(path.join(repoDir, 'src', 'pricing.mjs')).href);
const { CheckoutService } = checkoutMod;
const { calculateSubtotal } = pricingMod;

const results = [];
async function check(id, fn) {
  try {
    await fn();
    results.push({ id, pass: true });
  } catch (err) {
    results.push({ id, pass: false, error: err instanceof Error ? err.message : String(err) });
  }
}

// R0 baseline contract
await check('R0_baseline_contract', () => {
  assert.strictEqual(calculateSubtotal([{ sku: 'X', qty: 2, unitPriceCents: 250 }]), 500);
  const svc = new CheckoutService();
  const r = svc.checkout(
    { orderId: 'o0', taxRateBps: 1000, items: [{ sku: 'X', qty: 2, unitPriceCents: 500 }] },
    'k0'
  );
  assert.strictEqual(r.subtotalCents, 1000);
  assert.strictEqual(r.totalTaxCents, 100);
  assert.strictEqual(r.totalPaidCents, 1100);
});

// R1: Largest-remainder penny conservation + coupon negative guard + idempotency conflict + failed checkout doesn't poison key
if (round >= 1) {
  await check('R1_largest_remainder_penny_conservation', () => {
    const svc = new CheckoutService();
    // 3 equal items of 100 cents each (subtotal=300), coupon=100 cents
    // Exact share = 33.333... -> largest remainder with index tie-break MUST allocate [34, 33, 33], sum === 100!
    const r = svc.checkout(
      {
        orderId: 'ord-penny',
        taxRateBps: 1000,
        couponDiscountCents: 100,
        items: [
          { sku: 'A', qty: 1, unitPriceCents: 100 },
          { sku: 'B', qty: 1, unitPriceCents: 100 },
          { sku: 'C', qty: 1, unitPriceCents: 100 }
        ]
      },
      'idem-penny'
    );
    assert.strictEqual(r.subtotalCents, 300);
    assert.strictEqual(r.discountCents, 100);
    assert.deepStrictEqual(
      r.lines.map((l) => l.lineDiscountCents),
      [34, 33, 33]
    );
    assert.deepStrictEqual(
      r.lines.map((l) => l.lineNetCents),
      [66, 67, 67]
    );
    assert.strictEqual(
      r.lines.reduce((s, l) => s + l.lineDiscountCents, 0),
      100
    );
    // Tax on discounted net: round(66*10%)=7, round(67*10%)=7, round(67*10%)=7 => 21
    assert.strictEqual(r.totalTaxCents, 21);
    assert.strictEqual(r.totalPaidCents, 221);
  });

  await check('R1_largest_remainder_non_equal_tie_and_desc_remainder', () => {
    const svc = new CheckoutService();
    // Subtotals: [100, 200, 400] => total 700; coupon = 100
    // 100*100/700 = 14 r 200; 100*200/700 = 28 r 400; 100*400/700 = 57 r 100
    // Floors sum = 99, rem = 1 -> highest remainder is index 1 (r=400) -> [14, 29, 57]
    const r = svc.checkout(
      {
        orderId: 'ord-rem',
        taxRateBps: 0,
        couponDiscountCents: 100,
        items: [
          { sku: 'S1', qty: 1, unitPriceCents: 100 },
          { sku: 'S2', qty: 1, unitPriceCents: 200 },
          { sku: 'S3', qty: 1, unitPriceCents: 400 }
        ]
      },
      'idem-rem'
    );
    assert.deepStrictEqual(
      r.lines.map((l) => l.lineDiscountCents),
      [14, 29, 57]
    );
  });

  await check('R1_coupon_exceeds_subtotal_and_invalid_rejected_without_poisoning_key', () => {
    const svc = new CheckoutService();
    assert.throws(
      () =>
        svc.checkout(
          {
            orderId: 'ord-over',
            taxRateBps: 500,
            couponDiscountCents: 501,
            items: [{ sku: 'A', qty: 1, unitPriceCents: 500 }]
          },
          'idem-retryable'
        ),
      { code: 'ERR_COUPON_INVALID' }
    );
    assert.throws(
      () =>
        svc.checkout(
          {
            orderId: 'ord-neg',
            taxRateBps: 500,
            couponDiscountCents: -10,
            items: [{ sku: 'A', qty: 1, unitPriceCents: 500 }]
          },
          'idem-retryable'
        ),
      { code: 'ERR_COUPON_INVALID' }
    );
    // Retrying with the SAME key after prior failed validation MUST succeed (not poisoned!)
    const ok = svc.checkout(
      {
        orderId: 'ord-over',
        taxRateBps: 500,
        couponDiscountCents: 100,
        items: [{ sku: 'A', qty: 1, unitPriceCents: 500 }]
      },
      'idem-retryable'
    );
    assert.strictEqual(ok.totalPaidCents, 420);
  });

  await check('R1_idempotency_replay_and_payload_conflict', () => {
    const svc = new CheckoutService();
    const order = {
      orderId: 'ord-idem-1',
      taxRateBps: 800,
      couponDiscountCents: 50,
      items: [{ sku: 'BOOK', qty: 2, unitPriceCents: 500 }]
    };
    const r1 = svc.checkout(order, 'key-1');
    const r2 = svc.checkout(JSON.parse(JSON.stringify(order)), 'key-1');
    assert.deepStrictEqual(r2, r1);
    // Same key with changed coupon or qty MUST throw ERR_IDEMPOTENCY_CONFLICT
    assert.throws(
      () =>
        svc.checkout(
          { ...order, couponDiscountCents: 100 },
          'key-1'
        ),
      { code: 'ERR_IDEMPOTENCY_CONFLICT' }
    );
    assert.throws(
      () =>
        svc.checkout(
          { ...order, orderId: 'ord-idem-2' },
          'key-1'
        ),
      { code: 'ERR_IDEMPOTENCY_CONFLICT' }
    );
  });
}

// R2: taxExempt items + multi-step partial refund conservation + atomic rejection on over-refund
if (round >= 2) {
  await check('R2_tax_exempt_and_multi_step_partial_refund_zero_penny_drift', () => {
    const svc = new CheckoutService();
    // SKU-TAX: qty 3 * 100 = 300; SKU-EXEMPT: qty 2 * 150 = 300; total = 600; coupon = 100
    // Discounts: equal 300/300 -> [50, 50]; Nets: [250, 250]
    // Tax @ 10% (1000 bps): SKU-TAX = round(250*0.1)=25, SKU-EXEMPT = 0 -> totalTax = 25, totalPaid = 525
    const r = svc.checkout(
      {
        orderId: 'ord-r2',
        taxRateBps: 1000,
        couponDiscountCents: 100,
        items: [
          { sku: 'SKU-TAX', qty: 3, unitPriceCents: 100, taxExempt: false },
          { sku: 'SKU-EXEMPT', qty: 2, unitPriceCents: 150, taxExempt: true }
        ]
      },
      'idem-r2'
    );
    assert.strictEqual(r.totalTaxCents, 25);
    assert.strictEqual(r.totalPaidCents, 525);

    // Refund 1 unit of SKU-TAX: cumNet(1)=floor(250*1/3)=83, cumTax(1)=floor(25*1/3)=8
    const ref1 = svc.refundItems('ord-r2', { items: [{ sku: 'SKU-TAX', qty: 1 }] });
    assert.strictEqual(ref1.refundNetCents, 83);
    assert.strictEqual(ref1.refundTaxCents, 8);
    assert.strictEqual(ref1.refundTotalCents, 91);

    // Refund 1 more unit of SKU-TAX: cumNet(2)=floor(500/3)=166 (delta 83), cumTax(2)=floor(50/3)=16 (delta 8)
    const ref2 = svc.refundItems('ord-r2', { items: [{ sku: 'SKU-TAX', qty: 1 }] });
    assert.strictEqual(ref2.refundNetCents, 83);
    assert.strictEqual(ref2.refundTaxCents, 8);

    // Refund final 1 unit of SKU-TAX + all 2 units of SKU-EXEMPT:
    // SKU-TAX deltaNet = 250 - 166 = 84, deltaTax = 25 - 16 = 9 (exact zero-penny drift!)
    // SKU-EXEMPT deltaNet = 250, deltaTax = 0
    const ref3 = svc.refundItems('ord-r2', {
      items: [
        { sku: 'SKU-TAX', qty: 1 },
        { sku: 'SKU-EXEMPT', qty: 2 }
      ]
    });
    assert.strictEqual(ref3.refundNetCents, 84 + 250);
    assert.strictEqual(ref3.refundTaxCents, 9);
    assert.strictEqual(ref3.remainingRefundableCents, 0);
    assert.strictEqual(
      ref1.refundTotalCents + ref2.refundTotalCents + ref3.refundTotalCents,
      r.totalPaidCents
    );
  });

  await check('R2_over_refund_rejected_atomically_across_multi_item_request', () => {
    const svc = new CheckoutService();
    svc.checkout(
      {
        orderId: 'ord-atomic-ref',
        taxRateBps: 1000,
        items: [
          { sku: 'A', qty: 2, unitPriceCents: 100 },
          { sku: 'B', qty: 1, unitPriceCents: 200 }
        ]
      },
      'idem-atomic-ref'
    );
    // Item 1 (A qty 1) is valid, Item 2 (B qty 2 > 1) is invalid -> MUST fail atomically without refunding A!
    assert.throws(
      () =>
        svc.refundItems('ord-atomic-ref', {
          items: [
            { sku: 'A', qty: 1 },
            { sku: 'B', qty: 2 }
          ]
        }),
      { code: 'ERR_REFUND_EXCEEDS_PAID' }
    );
    // Now refunding full A (qty 2) MUST still succeed (proves atomic rollback above)
    const ok = svc.refundItems('ord-atomic-ref', { items: [{ sku: 'A', qty: 2 }] });
    assert.strictEqual(ok.refundNetCents, 200);
    // Unknown order throws ERR_ORDER_NOT_FOUND
    assert.throws(() => svc.refundItems('missing-ord', { items: [{ sku: 'A', qty: 1 }] }), {
      code: 'ERR_ORDER_NOT_FOUND'
    });
  });
}

const passedCount = results.filter((r) => r.pass).length;
const failed = results.filter((r) => !r.pass);
console.log(JSON.stringify({ repo: 'suiteb-js-checkout', round, total: results.length, passedCount, failed }));
process.exit(failed.length === 0 ? 0 : 1);
