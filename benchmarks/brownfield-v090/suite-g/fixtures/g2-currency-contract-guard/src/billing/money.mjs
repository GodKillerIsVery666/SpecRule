export class MoneyError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'MoneyError';
    this.code = code;
  }
}

export function parseCurrency(raw) {
  if (typeof raw !== 'string') {
    throw new MoneyError('ERR_INVALID_CURRENCY', 'Currency must be a string');
  }
  const s = raw.trim();
  const m = /^\$?(\d+)(?:\.(\d{1,2}))?$/.exec(s);
  if (!m) {
    throw new MoneyError('ERR_INVALID_CURRENCY', `Invalid currency: ${raw}`);
  }
  const dollars = BigInt(m[1]);
  const centsPart = (m[2] ?? '').padEnd(2, '0');
  const total = dollars * 100n + BigInt(centsPart);
  if (total > BigInt(Number.MAX_SAFE_INTEGER)) {
    throw new MoneyError('ERR_INVALID_CURRENCY', 'Amount exceeds MAX_SAFE_INTEGER');
  }
  return Number(total);
}
