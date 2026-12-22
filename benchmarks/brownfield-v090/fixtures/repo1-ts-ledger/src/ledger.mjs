export class LedgerError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'LedgerError';
    this.code = code;
  }
}

export class LedgerService {
  constructor() {
    this.accounts = new Map();
  }

  createAccount(accountId, initialBalance = 0) {
    if (!accountId || typeof accountId !== 'string') {
      throw new LedgerError('ERR_INVALID_ACCOUNT', 'Account ID must be a non-empty string');
    }
    if (!Number.isSafeInteger(initialBalance) || initialBalance < 0) {
      throw new LedgerError('ERR_INVALID_AMOUNT', 'Initial balance must be a non-negative integer');
    }
    if (this.accounts.has(accountId)) {
      throw new LedgerError('ERR_ACCOUNT_EXISTS', `Account ${accountId} already exists`);
    }
    this.accounts.set(accountId, { balance: initialBalance });
  }

  getBalance(accountId) {
    const acc = this.accounts.get(accountId);
    if (!acc) {
      throw new LedgerError('ERR_ACCOUNT_NOT_FOUND', `Account ${accountId} not found`);
    }
    return acc.balance;
  }

  deposit(accountId, amount) {
    if (!Number.isSafeInteger(amount) || amount <= 0) {
      throw new LedgerError('ERR_INVALID_AMOUNT', 'Deposit amount must be a positive safe integer');
    }
    const acc = this.accounts.get(accountId);
    if (!acc) {
      throw new LedgerError('ERR_ACCOUNT_NOT_FOUND', `Account ${accountId} not found`);
    }
    acc.balance += amount;
    return acc.balance;
  }

  withdraw(accountId, amount) {
    if (!Number.isSafeInteger(amount) || amount <= 0) {
      throw new LedgerError('ERR_INVALID_AMOUNT', 'Withdraw amount must be a positive safe integer');
    }
    const acc = this.accounts.get(accountId);
    if (!acc) {
      throw new LedgerError('ERR_ACCOUNT_NOT_FOUND', `Account ${accountId} not found`);
    }
    if (acc.balance < amount) {
      throw new LedgerError('ERR_INSUFFICIENT_FUNDS', 'Insufficient funds');
    }
    acc.balance -= amount;
    return acc.balance;
  }
}
