export class CheckoutError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'CheckoutError';
    this.code = code;
  }
}

export function calculateSubtotal(items) {
  if (!Array.isArray(items) || items.length === 0) {
    throw new CheckoutError('ERR_INVALID_INPUT', 'Items must be a non-empty array');
  }
  let subtotal = 0;
  for (const item of items) {
    if (!item || typeof item.sku !== 'string' || !item.sku.trim()) {
      throw new CheckoutError('ERR_INVALID_INPUT', 'Item sku must be a non-empty string');
    }
    if (!Number.isSafeInteger(item.qty) || item.qty <= 0) {
      throw new CheckoutError('ERR_INVALID_INPUT', `Invalid qty for ${item.sku}`);
    }
    if (!Number.isSafeInteger(item.unitPriceCents) || item.unitPriceCents < 0) {
      throw new CheckoutError('ERR_INVALID_INPUT', `Invalid unitPriceCents for ${item.sku}`);
    }
    subtotal += item.qty * item.unitPriceCents;
  }
  return subtotal;
}
