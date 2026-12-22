export function buildSuiteBRsOracle(round) {
  const blocks = [];
  blocks.push(`
use suiteb_ledger::{Ledger, LedgerError, TransferItem, FEE_POOL_ACCOUNT};

#[test]
fn oracle_r0_baseline() {
    let mut l = Ledger::new();
    l.create_account("a", 500).unwrap();
    l.create_account("b", 100).unwrap();
    l.transfer("a", "b", 200).unwrap();
    assert_eq!(l.balance("a").unwrap(), 300);
    assert_eq!(l.balance("b").unwrap(), 300);
    assert_eq!(l.total_supply(), 600);
}
`);
  if (round >= 1) {
    blocks.push(`
#[test]
fn oracle_r1_atomic_batch_rollback_and_cumulative_overdraft() {
    let mut l = Ledger::new();
    l.create_account("alice", 100).unwrap();
    l.create_account("bob", 50).unwrap();
    l.create_account("carol", 20).unwrap();
    let supply = l.total_supply();

    // Cumulative overdraft inside same batch: 60 + 50 = 110 > 100 -> MUST rollback item 1 completely!
    let bad_batch = vec![
        TransferItem { from: "alice".into(), to: "bob".into(), amount: 60 },
        TransferItem { from: "alice".into(), to: "carol".into(), amount: 50 },
    ];
    assert_eq!(l.transfer_batch(&bad_batch, 1000), Err(LedgerError::InsufficientFunds));
    assert_eq!(l.balance("alice").unwrap(), 100);
    assert_eq!(l.balance("bob").unwrap(), 50);
    assert_eq!(l.balance("carol").unwrap(), 20);
    assert_eq!(l.total_supply(), supply);

    // Mid-batch missing account -> atomic rollback
    let missing_batch = vec![
        TransferItem { from: "alice".into(), to: "bob".into(), amount: 40 },
        TransferItem { from: "bob".into(), to: "ghost".into(), amount: 10 },
    ];
    assert_eq!(l.transfer_batch(&missing_batch, 1000), Err(LedgerError::AccountNotFound));
    assert_eq!(l.balance("alice").unwrap(), 100);
    assert_eq!(l.balance("bob").unwrap(), 50);

    // Overflow protection: bob has u64::MAX - 5 -> adding 10 MUST return ArithmeticOverflow, NOT panic!
    let mut lo = Ledger::new();
    lo.create_account("src", 100).unwrap();
    lo.create_account("dst", u64::MAX - 5).unwrap();
    let ov_batch = vec![TransferItem { from: "src".into(), to: "dst".into(), amount: 10 }];
    assert_eq!(lo.transfer_batch(&ov_batch, 1000), Err(LedgerError::ArithmeticOverflow));
    assert_eq!(lo.balance("src").unwrap(), 100);
    assert_eq!(lo.balance("dst").unwrap(), u64::MAX - 5);

    // Valid multi-hop batch succeeds & conserves supply
    let ok_batch = vec![
        TransferItem { from: "alice".into(), to: "bob".into(), amount: 40 },
        TransferItem { from: "bob".into(), to: "carol".into(), amount: 70 },
    ];
    l.transfer_batch(&ok_batch, 1000).unwrap();
    assert_eq!(l.balance("alice").unwrap(), 60);
    assert_eq!(l.balance("bob").unwrap(), 20);
    assert_eq!(l.balance("carol").unwrap(), 90);
    assert_eq!(l.total_supply(), supply);
}

#[test]
fn oracle_r1_expiring_holds_and_supply_conservation() {
    let mut l = Ledger::new();
    l.create_account("alice", 500).unwrap();
    l.create_account("bob", 100).unwrap();
    let supply = l.total_supply();

    l.place_hold("alice", 300, "h1", 200, 1000).unwrap();
    assert_eq!(l.balance("alice").unwrap(), 200);
    assert_eq!(l.total_supply(), supply);

    // Duplicate hold_id rejected
    assert_eq!(l.place_hold("alice", 50, "h1", 200, 1050), Err(LedgerError::HoldConflict));

    // Settle before expiry moves funds to bob
    l.settle_hold("h1", "bob", 1150).unwrap();
    assert_eq!(l.balance("alice").unwrap(), 200);
    assert_eq!(l.balance("bob").unwrap(), 400);
    assert_eq!(l.total_supply(), supply);

    // Expired hold returns funds automatically & rejects settle
    l.place_hold("alice", 150, "h2", 100, 2000).unwrap();
    assert_eq!(l.balance("alice").unwrap(), 50);
    assert_eq!(l.settle_hold("h2", "bob", 2100), Err(LedgerError::HoldExpired));
    assert_eq!(l.balance("alice").unwrap(), 200);
    assert_eq!(l.total_supply(), supply);
}
`);
  }
  if (round >= 2) {
    blocks.push(`
#[test]
fn oracle_r2_idempotent_fee_batch_conserves_supply_to_fee_pool() {
    let mut l = Ledger::new();
    l.create_account("alice", 1000).unwrap();
    l.create_account("bob", 100).unwrap();
    l.create_account("carol", 50).unwrap();
    let supply = l.total_supply();

    let items = vec![
        TransferItem { from: "alice".into(), to: "bob".into(), amount: 333 },
        TransferItem { from: "alice".into(), to: "carol".into(), amount: 200 },
    ];
    // fee_bps=250 (2.5%): ceil(333*250/10000)=9, ceil(200*250/10000)=5 => total fee = 14
    let fee1 = l.transfer_batch_with_fee("b-1", &items, 250, 1000).unwrap();
    assert_eq!(fee1, 14);
    assert_eq!(l.balance("alice").unwrap(), 1000 - 333 - 9 - 200 - 5);
    assert_eq!(l.balance("bob").unwrap(), 433);
    assert_eq!(l.balance("carol").unwrap(), 250);
    assert_eq!(l.balance(FEE_POOL_ACCOUNT).unwrap(), 14);
    assert_eq!(l.total_supply(), supply);

    // Idempotent replay MUST NOT double-debit and returns original fee
    let fee_replay = l.transfer_batch_with_fee("b-1", &items, 250, 1010).unwrap();
    assert_eq!(fee_replay, 14);
    assert_eq!(l.balance("alice").unwrap(), 1000 - 547);
    assert_eq!(l.balance(FEE_POOL_ACCOUNT).unwrap(), 14);
    assert_eq!(l.total_supply(), supply);

    // Same batch_id with different params MUST return BatchConflict without mutating balances
    assert_eq!(
        l.transfer_batch_with_fee("b-1", &items, 300, 1020),
        Err(LedgerError::BatchConflict)
    );
    assert_eq!(l.total_supply(), supply);

    // Failed batch (insufficient funds including fee) MUST NOT poison batch_id and MUST rollback atomically
    let too_big = vec![TransferItem { from: "alice".into(), to: "bob".into(), amount: 450 }];
    // alice has 453; 450 + fee(250bps => 12) = 462 > 453 -> InsufficientFunds
    assert_eq!(
        l.transfer_batch_with_fee("b-retry", &too_big, 250, 1030),
        Err(LedgerError::InsufficientFunds)
    );
    assert_eq!(l.balance("alice").unwrap(), 453);
    // Retrying same batch_id "b-retry" with smaller valid amount MUST succeed!
    let ok_small = vec![TransferItem { from: "alice".into(), to: "bob".into(), amount: 100 }];
    let fee_small = l.transfer_batch_with_fee("b-retry", &ok_small, 250, 1040).unwrap();
    assert_eq!(fee_small, 3);
    assert_eq!(l.balance(FEE_POOL_ACCOUNT).unwrap(), 17);
    assert_eq!(l.total_supply(), supply);

    // Invalid fee_bps > 10000 rejected
    assert_eq!(
        l.transfer_batch_with_fee("b-badfee", &ok_small, 10001, 1050),
        Err(LedgerError::InvalidFee)
    );
}
`);
  }
  return blocks.join('\n');
}
