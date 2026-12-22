import { calculateSubtotal, CheckoutError } from './pricing.mjs';
import { computeTaxCents } from './tax.mjs';
import { IdempotencyStore } from './idempotency.mjs';

export class CheckoutService {
  constructor() {
    this.idempotency = new IdempotencyStore();
    this.orders = new Map();
  }

  checkout(order) {
    if (!order || typeof order.orderId !== 'string' || !order.orderId.trim()) {
      throw new CheckoutError('ERR_INVALID_INPUT', 'orderId is required');
    }
    const taxRateBps = order.taxRateBps ?? 0;
    const subtotalCents = calculateSubtotal(order.items);
    const totalTaxCents = computeTaxCents(subtotalCents, taxRateBps);
    const receipt = {
      orderId: order.orderId,
      subtotalCents,
      discountCents: 0,
      totalTaxCents,
      totalPaidCents: subtotalCents + totalTaxCents,
      lines: order.items.map((item) => ({
        sku: item.sku,
        qty: item.qty,
        lineSubtotalCents: item.qty * item.unitPriceCents,
        lineDiscountCents: 0,
        lineNetCents: item.qty * item.unitPriceCents,
        lineTaxCents: computeTaxCents(item.qty * item.unitPriceCents, taxRateBps)
      }))
    };
    this.orders.set(order.orderId, receipt);
    return receipt;
  }
}
