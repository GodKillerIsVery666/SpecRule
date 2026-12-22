use suiteb_ledger::{Ledger, LedgerError};

#[test]
fn baseline_single_transfer_conserves_supply() {
    let mut ledger = Ledger::new();
    ledger.create_account("alice", 1000).unwrap();
    ledger.create_account("bob", 200).unwrap();
    assert_eq!(ledger.total_supply(), 1200);
    ledger.transfer("alice", "bob", 300).unwrap();
    assert_eq!(ledger.balance("alice").unwrap(), 700);
    assert_eq!(ledger.balance("bob").unwrap(), 500);
    assert_eq!(ledger.total_supply(), 1200);
    assert_eq!(
        ledger.transfer("alice", "alice", 10),
        Err(LedgerError::SelfTransfer)
    );
}
