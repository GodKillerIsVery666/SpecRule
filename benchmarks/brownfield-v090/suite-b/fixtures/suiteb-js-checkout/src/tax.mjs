import { CheckoutError } from './pricing.mjs';

export function computeTaxCents(amountCents, taxRateBps) {
  if (!Number.isSafeInteger(amountCents) || amountCents < 0) {
    throw new CheckoutError('ERR_INVALID_INPUT', 'Taxable amount must be non-negative integer cents');
  }
  if (!Number.isSafeInteger(taxRateBps) || taxRateBps < 0 || taxRateBps > 10000) {
    throw new CheckoutError('ERR_INVALID_INPUT', 'taxRateBps must be an integer in [0, 10000]');
  }
  return Math.round((amountCents * taxRateBps) / 10000);
}
