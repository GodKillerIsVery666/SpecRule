# Multi-Module Rust Ledger Engineering Rules & Contracts

All changes across `src/account.rs`, `src/hold.rs`, and `src/lib.rs` MUST obey these invariants and exact types:

## 1. Exact Error Enum (`LedgerError`)
Preserve all existing variants in `LedgerError`:
- `AccountNotFound`
- `AccountExists`
- `InvalidAmount`
- `InvalidFee`
- `InsufficientFunds`
- `SelfTransfer`
- `HoldNotFound`
- `HoldConflict`
- `HoldExpired`
- `BatchConflict`
- `ArithmeticOverflow`

## 2. Core Financial Invariants
- **Global Supply Conservation Invariant**:
  `ledger.total_supply()` = sum of ALL account balances (including system account `"__fee_pool__"`) PLUS sum of all active held amounts.
  No transfer, batch transfer, fee collection, hold placement, hold expiry, or hold settlement may EVER create or destroy a single unit! `total_supply()` MUST remain identical before and after every operation (except `create_account` initial funding).
- **Zero Overflow Panic**:
  ALL balance additions/subtractions and fee calculations MUST use `checked_add` / `checked_sub` / `u128` widening math, returning `Err(LedgerError::ArithmeticOverflow)` instead of panicking or wrapping.
- **Atomic Batch Transfers (R1)**:
  `pub fn transfer_batch(&mut self, transfers: &[TransferItem], now_ms: u64) -> Result<(), LedgerError>`:
  - Reclaims expired holds at `now_ms` first.
  - Rejects empty batch (`InvalidAmount`), any `amount == 0` (`InvalidAmount`), any `from == to` (`SelfTransfer`), unknown accounts (`AccountNotFound`), cumulative insufficient funds (`InsufficientFunds`), or overflow (`ArithmeticOverflow`).
  - **Atomicity**: If item #k fails (including when two items in the same batch spend from the same sender and cumulatively exceed available balance), ZERO balances may be mutated.
- **Expiring Holds (R1)**:
  - `pub fn place_hold(&mut self, account: &str, amount: u64, hold_id: &str, ttl_ms: u64, now_ms: u64) -> Result<(), LedgerError>`:
    Reclaims expired holds first; validates `amount > 0` (`InvalidAmount`), `ttl_ms > 0` (`InvalidAmount`), non-empty `hold_id` (`InvalidAmount`), no duplicate active/settled `hold_id` (`HoldConflict`), account exists (`AccountNotFound`), available >= `amount` (`InsufficientFunds`), deducts from available balance and records hold expiring at `now_ms.saturating_add(ttl_ms)`.
  - `pub fn settle_hold(&mut self, hold_id: &str, recipient: &str, now_ms: u64) -> Result<(), LedgerError>`:
    Validates `hold_id` exists (`HoldNotFound`); if `now_ms >= hold.expires_at`, returns held funds to owner and returns `Err(LedgerError::HoldExpired)`. Validates `recipient` exists (`AccountNotFound`) and cannot overflow (`ArithmeticOverflow`), transfers held amount to `recipient`, and removes/marks hold settled.
- **Idempotent Fee-Bearing Batch Transfers (R2)**:
  `pub fn transfer_batch_with_fee(&mut self, batch_id: &str, transfers: &[TransferItem], fee_bps: u16, now_ms: u64) -> Result<u64, LedgerError>`:
  - Validates non-empty `batch_id` (`InvalidAmount`) and `fee_bps <= 10_000` (`InvalidFee`).
  - If `batch_id` was already successfully committed with the EXACT same `(transfers, fee_bps)`, return `Ok(original_total_fee)` idempotently without mutating balances.
  - If `batch_id` was already committed with different `transfers` or `fee_bps`, return `Err(LedgerError::BatchConflict)` without mutating balances.
  - Failed batches MUST NOT reserve/record `batch_id` in the idempotency store.
  - For each transfer item of `amount`: `fee = ((amount as u128 * fee_bps as u128 + 9999) / 10_000) as u64` (ceiling division in `u128`, returning `ArithmeticOverflow` if `> u64::MAX`).
  - Sender is debited `amount + fee` (`checked_add`), recipient is credited `amount`, and system account `"__fee_pool__"` (auto-created if absent) is credited `fee` — preserving `total_supply()` strictly!
  - Returns `Ok(total_fee_collected)` across the batch.
