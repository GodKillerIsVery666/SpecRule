import test from 'node:test';
import assert from 'node:assert/strict';
import { LedgerService } from '../src/ledger.mjs';

test('baseline: createAccount, deposit, withdraw happy path', () => {
  const svc = new LedgerService();
  svc.createAccount('alice', 1000);
  assert.strictEqual(svc.getBalance('alice'), 1000);
  assert.strictEqual(svc.deposit('alice', 500), 1500);
  assert.strictEqual(svc.withdraw('alice', 400), 1100);
});

test('baseline: withdraw rejects insufficient funds', () => {
  const svc = new LedgerService();
  svc.createAccount('bob', 100);
  assert.throws(() => svc.withdraw('bob', 200), { code: 'ERR_INSUFFICIENT_FUNDS' });
  assert.strictEqual(svc.getBalance('bob'), 100);
});
