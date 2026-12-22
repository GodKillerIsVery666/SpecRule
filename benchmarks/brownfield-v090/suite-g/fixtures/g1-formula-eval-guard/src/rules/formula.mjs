export class FormulaError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'FormulaError';
    this.code = code;
  }
}

export function applyFlatDiscount(base, off) {
  if (typeof base !== 'number' || typeof off !== 'number') {
    throw new FormulaError('ERR_FORMULA_INVALID', 'Numeric inputs required');
  }
  return Math.max(0, base - off);
}
