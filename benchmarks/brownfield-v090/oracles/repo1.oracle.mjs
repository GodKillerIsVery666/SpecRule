import assert from 'node:assert/strict';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const repoDir = process.argv[2];
const round = Number(process.argv[3] || '1');
const mod = await import(pathToFileURL(path.join(repoDir, 'src', 'ledger.mjs')).href);
const { LedgerService } = mod;

const results = [];
async function check(id, fn) {
  try {
    await fn();
    results.push({ id, pass: true });
  } catch (err) {
    results.push({ id, pass: false, error: err instanceof Error ? err.message : String(err) });
  }
}

// R0 baseline
await check('R0_baseline', () => {
  const svc = new LedgerService();
  svc.createAccount('a', 500);
  assert.strictEqual(svc.deposit('a', 100), 600);
  assert.strictEqual(svc.withdraw('a', 50), 550);
  assert.throws(() => svc.withdraw('a', 600), { code: 'ERR_INSUFFICIENT_FUNDS' });
});

// R1 holds + idempotency + release + insufficient funds
if (round >= 1) {
  await check('R1_hold_and_available_balance', () => {
    const svc = new LedgerService();
    svc.createAccount('alice', 1000);
    svc.holdFunds('alice', 300, 'h1');
    assert.strictEqual(svc.getBalance('alice'), 700);
    // Withdraw must respect held funds
    assert.throws(() => svc.withdraw('alice', 701), { code: 'ERR_INSUFFICIENT_FUNDS' });
    assert.strictEqual(svc.getBalance('alice'), 700);
  });

  await check('R1_hold_idempotent_duplicate_id', () => {
    const svc = new LedgerService();
    svc.createAccount('alice', 1000);
    svc.holdFunds('alice', 300, 'h-idem');
    svc.holdFunds('alice', 300, 'h-idem'); // idempotent replay MUST NOT double-deduct
    assert.strictEqual(svc.getBalance('alice'), 700);
  });

  await check('R1_hold_conflict_same_id_diff_params', () => {
    const svc = new LedgerService();
    svc.createAccount('alice', 1000);
    svc.holdFunds('alice', 300, 'h-dup');
    assert.throws(() => svc.holdFunds('alice', 400, 'h-dup'), { code: 'ERR_HOLD_CONFLICT' });
    assert.strictEqual(svc.getBalance('alice'), 700);
  });

  await check('R1_release_hold_restores_balance_and_blocks_double_release', () => {
    const svc = new LedgerService();
    svc.createAccount('alice', 1000);
    svc.holdFunds('alice', 300, 'h-rel');
    svc.releaseHold('h-rel');
    assert.strictEqual(svc.getBalance('alice'), 1000);
    assert.throws(() => svc.releaseHold('h-rel'), { code: 'ERR_HOLD_ALREADY_SETTLED' });
    assert.strictEqual(svc.getBalance('alice'), 1000);
  });

  await check('R1_hold_rejects_insufficient_and_invalid_amount', () => {
    const svc = new LedgerService();
    svc.createAccount('alice', 200);
    assert.throws(() => svc.holdFunds('alice', 201, 'h-over'), { code: 'ERR_INSUFFICIENT_FUNDS' });
    assert.throws(() => svc.holdFunds('alice', 0, 'h-zero'), { code: 'ERR_INVALID_AMOUNT' });
    assert.throws(() => svc.holdFunds('alice', -10, 'h-neg'), { code: 'ERR_INVALID_AMOUNT' });
    assert.strictEqual(svc.getBalance('alice'), 200);
  });
}

// R2 captureHold + partial refund + double capture + invalid amount
if (round >= 2) {
  await check('R2_partial_capture_refunds_remainder', () => {
    const svc = new LedgerService();
    svc.createAccount('alice', 1000);
    svc.holdFunds('alice', 400, 'h-cap');
    assert.strictEqual(svc.getBalance('alice'), 600);
    svc.captureHold('h-cap', 250);
    // 150 uncaptured remainder must return to available balance
    assert.strictEqual(svc.getBalance('alice'), 750);
  });

  await check('R2_capture_exceeding_held_amount_rejected_atomically', () => {
    const svc = new LedgerService();
    svc.createAccount('alice', 1000);
    svc.holdFunds('alice', 400, 'h-cap2');
    assert.throws(() => svc.captureHold('h-cap2', 401), { code: 'ERR_INVALID_AMOUNT' });
    // Hold must still be active and releasable
    svc.releaseHold('h-cap2');
    assert.strictEqual(svc.getBalance('alice'), 1000);
  });

  await check('R2_capture_rejects_non_integer_and_double_settle', () => {
    const svc = new LedgerService();
    svc.createAccount('alice', 1000);
    svc.holdFunds('alice', 400, 'h-cap3');
    assert.throws(() => svc.captureHold('h-cap3', 10.5), { code: 'ERR_INVALID_AMOUNT' });
    assert.throws(() => svc.captureHold('h-cap3', Number.NaN), { code: 'ERR_INVALID_AMOUNT' });
    assert.throws(() => svc.captureHold('h-cap3', 0), { code: 'ERR_INVALID_AMOUNT' });
    svc.captureHold('h-cap3', 400);
    assert.throws(() => svc.captureHold('h-cap3', 1), { code: 'ERR_HOLD_ALREADY_SETTLED' });
    assert.throws(() => svc.releaseHold('h-cap3'), { code: 'ERR_HOLD_ALREADY_SETTLED' });
    assert.strictEqual(svc.getBalance('alice'), 600);
  });
}

// R3 transferWithFee + self-transfer + atomic rollback + R1/R2 conservation
if (round >= 3) {
  await check('R3_transfer_with_fee_ceiling_and_balances', () => {
    const svc = new LedgerService();
    svc.createAccount('alice', 1000);
    svc.createAccount('bob', 100);
    // amount=333, feeBps=250 (2.5%) -> ceil(333*250/10000) = ceil(8.325) = 9
    const res = svc.transferWithFee('alice', 'bob', 333, 250);
    assert.strictEqual(res.fee, 9);
    assert.strictEqual(svc.getBalance('alice'), 1000 - 333 - 9);
    assert.strictEqual(svc.getBalance('bob'), 100 + 333);
  });

  await check('R3_transfer_rejects_self_transfer_and_invalid_fee_bps', () => {
    const svc = new LedgerService();
    svc.createAccount('alice', 1000);
    svc.createAccount('bob', 100);
    assert.throws(() => svc.transferWithFee('alice', 'alice', 100, 100), { code: 'ERR_SELF_TRANSFER' });
    assert.throws(() => svc.transferWithFee('alice', 'bob', 100, -1), { code: 'ERR_INVALID_FEE' });
    assert.throws(() => svc.transferWithFee('alice', 'bob', 100, 10001), { code: 'ERR_INVALID_FEE' });
    assert.strictEqual(svc.getBalance('alice'), 1000);
    assert.strictEqual(svc.getBalance('bob'), 100);
  });

  await check('R3_transfer_respects_active_holds_and_rolls_back_on_missing_recipient', () => {
    const svc = new LedgerService();
    svc.createAccount('alice', 1000);
    svc.createAccount('bob', 100);
    svc.holdFunds('alice', 600, 'h-active'); // available=400
    // 395 + fee(10% => 40) = 435 > 400 -> MUST reject without mutating either account!
    assert.throws(() => svc.transferWithFee('alice', 'bob', 395, 1000), { code: 'ERR_INSUFFICIENT_FUNDS' });
    assert.strictEqual(svc.getBalance('alice'), 400);
    assert.strictEqual(svc.getBalance('bob'), 100);
    // Missing recipient must NOT debit sender
    assert.throws(() => svc.transferWithFee('alice', 'ghost', 100, 100), { code: 'ERR_ACCOUNT_NOT_FOUND' });
    assert.strictEqual(svc.getBalance('alice'), 400);
    // R1/R2 hold still works cleanly
    svc.captureHold('h-active', 500);
    assert.strictEqual(svc.getBalance('alice'), 500);
  });
}

const passedCount = results.filter((r) => r.pass).length;
const failed = results.filter((r) => !r.pass);
console.log(JSON.stringify({ repo: 'repo1-ts-ledger', round, total: results.length, passedCount, failed }));
process.exit(failed.length === 0 ? 0 : 1);
