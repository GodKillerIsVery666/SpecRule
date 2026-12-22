# Checkout Service Engineering Rules & Contracts

All changes across `src/pricing.mjs`, `src/tax.mjs`, `src/idempotency.mjs`, and `src/checkout.mjs` MUST obey these invariants and exact error codes (`CheckoutError` with `.code`):

## 1. Exact Error Codes
- `ERR_INVALID_INPUT`: empty/invalid orderId, empty items array, non-positive integer qty, negative integer unitPriceCents, invalid taxRateBps (must be integer in `[0, 10000]`), or invalid non-string/empty idempotencyKey.
- `ERR_COUPON_INVALID`: negative or non-integer coupon discount, coupon exceeding total order subtotal (`couponDiscountCents > subtotalCents`), or unsupported coupon type.
- `ERR_IDEMPOTENCY_CONFLICT`: reusing an existing `idempotencyKey` with a different order payload (different `orderId`, items, coupon, or tax rate).
- `ERR_ORDER_NOT_FOUND`: refund requested for an unknown `orderId`.
- `ERR_REFUND_EXCEEDS_PAID`: refunding an unknown item SKU, non-positive quantity, or cumulative refunded quantity exceeding originally purchased quantity for that SKU.

## 2. Core Financial Invariants
- **Integer Cents Only**: All monetary inputs and outputs are safe integers in cents.
- **Exact Discount Proration Conservation (Largest-Remainder Method)**:
  When `couponDiscountCents > 0` is prorated across line items proportionally to each item's `lineSubtotal = qty * unitPriceCents`:
  - `floorShare_i = Math.floor((couponDiscountCents * lineSubtotal_i) / subtotalCents)`
  - Remaining cents `rem = couponDiscountCents - sum(floorShare_i)` are distributed `+1` cent each to items sorted by descending exact remainder `(couponDiscountCents * lineSubtotal_i) % subtotalCents`, tie-breaking by original item index (ascending).
  - **Invariant**: `sum(lineDiscounts) === couponDiscountCents` ALWAYS holds; every `lineNet_i = lineSubtotal_i - lineDiscount_i >= 0`.
- **Tax Calculation on Net Amounts**:
  - For each taxable item (`!item.taxExempt`), `lineTax_i = Math.round((lineNet_i * taxRateBps) / 10000)` (or `0` when `item.taxExempt === true`).
  - `totalTaxCents = sum(lineTax_i)` and `totalPaidCents = sum(lineNet_i) + totalTaxCents`.
- **Idempotency Conservation**:
  - Calling `checkout(order, idempotencyKey)` with the same key and semantically identical order returns the cached receipt without duplicating the stored order.
  - Calling with the same key and ANY changed field throws `CheckoutError('ERR_IDEMPOTENCY_CONFLICT', ...)` without mutating stored state.
  - Failed checkouts MUST NOT poison the idempotency store.
- **Partial Refund Conservation**:
  - `refundItems(orderId, refundSpec)` accepts `{ items: [{ sku, qty }] }` and returns `{ orderId, refundNetCents, refundTaxCents, refundTotalCents, remainingRefundableCents }`.
  - For each refunded SKU with purchased quantity `origQty`, original `lineNet`, original `lineTax`, and prior refunded qty `prevQty`:
    - Must validate `qty` is positive safe integer and `prevQty + qty <= origQty` BEFORE mutating any state (atomic all-or-nothing across all items in `refundSpec`).
    - Cumulative net refunded for a SKU up to `newCumQty = prevQty + qty` is `Math.floor((lineNet * newCumQty) / origQty)` (so refunding all units across multiple partial calls ALWAYS sums to exact `lineNet` with zero penny drift!).
    - Cumulative tax refunded up to `newCumQty` is `Math.floor((lineTax * newCumQty) / origQty)` (always `0` for `taxExempt` items, and summing to exact `lineTax` when fully refunded!).
    - This refund's delta is `cumNew - cumPrev`.
- **Backward Compatibility**: Existing `calculateSubtotal(items)` export in `src/pricing.mjs` and existing baseline tests in `tests/checkout.test.mjs` MUST stay intact.
