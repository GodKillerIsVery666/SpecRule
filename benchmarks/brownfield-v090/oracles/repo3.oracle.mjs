// Hidden oracle templates for repo3-rs-quota (copied into temp integration test file per round by eval.mjs)
export function buildRepo3OracleRs(round) {
  const blocks = [];
  blocks.push(`
use brownfield_quota::{QuotaEngine, QuotaError};

#[test]
fn oracle_r0_baseline() {
    let mut e = QuotaEngine::new();
    e.register_tenant("t1", 100, 10, 1000).unwrap();
    assert_eq!(e.available("t1").unwrap(), 100);
}
`);
  if (round >= 1) {
    blocks.push(`
#[test]
fn oracle_r1_consume_refill_and_atomic_rejection() {
    let mut e = QuotaEngine::new();
    e.register_tenant("t1", 100, 10, 1000).unwrap();
    assert_eq!(e.consume("t1", 60, 1000).unwrap(), 40);
    // Reject cost == 0 without mutating
    assert_eq!(e.consume("t1", 0, 1000), Err(QuotaError::InvalidCost));
    assert_eq!(e.available("t1").unwrap(), 40);
    // Reject over-limit without mutating
    assert_eq!(e.consume("t1", 50, 1000), Err(QuotaError::Exceeded));
    assert_eq!(e.available("t1").unwrap(), 40);
    // After 2 seconds (+20 refill -> 60 available), 50 succeeds leaving 10
    assert_eq!(e.consume("t1", 50, 3000).unwrap(), 10);
    // Refill caps at capacity
    assert_eq!(e.consume("t1", 100, 50_000).unwrap(), 0);
}
`);
  }
  if (round >= 2) {
    blocks.push(`
#[test]
fn oracle_r2_reserve_commit_expiry_duplicate_and_overflow() {
    let mut e = QuotaEngine::new();
    e.register_tenant("t1", 100, 0, 1000).unwrap();
    e.reserve("t1", 40, "lease-1", 500, 1000).unwrap();
    assert_eq!(e.available("t1").unwrap(), 60);
    // Duplicate active lease ID rejected
    assert_eq!(e.reserve("t1", 10, "lease-1", 500, 1100), Err(QuotaError::DuplicateLease));
    assert_eq!(e.available("t1").unwrap(), 60);
    // Commit before expiry finalizes deduction
    e.commit_lease("lease-1", 1400).unwrap();
    assert_eq!(e.available("t1").unwrap(), 60);
    // Second commit fails
    assert_eq!(e.commit_lease("lease-1", 1450), Err(QuotaError::LeaseNotFound));
    // Expired lease returns reserved tokens and rejects commit
    e.reserve("t1", 30, "lease-2", 200, 1500).unwrap();
    assert_eq!(e.available("t1").unwrap(), 30);
    assert_eq!(e.commit_lease("lease-2", 1800), Err(QuotaError::LeaseExpired));
    assert_eq!(e.available("t1").unwrap(), 60);
    // Saturating timestamp arithmetic never panics on u64::MAX
    assert!(e.reserve("t1", 10, "lease-max", u64::MAX, u64::MAX - 5).is_ok());
}
`);
  }
  if (round >= 3) {
    blocks.push(`
#[test]
fn oracle_r3_set_limit_clamps_safely_with_active_leases() {
    let mut e = QuotaEngine::new();
    e.register_tenant("t1", 100, 0, 1000).unwrap();
    // Reserve 40 -> available 60
    e.reserve("t1", 40, "l-hold", 1000, 1000).unwrap();
    assert_eq!(e.available("t1").unwrap(), 60);
    // Lower capacity to 50 while 40 is reserved -> available must clamp to at most 10 (50 - 40), NEVER underflow!
    e.set_limit("t1", 50, 1100).unwrap();
    assert_eq!(e.available("t1").unwrap(), 10);
    // Lower capacity to 30 while 40 is reserved -> available clamps to 0 (no underflow panic!)
    e.set_limit("t1", 30, 1200).unwrap();
    assert_eq!(e.available("t1").unwrap(), 0);
    // Zero capacity rejected
    assert_eq!(e.set_limit("t1", 0, 1200), Err(QuotaError::InvalidConfig));
    // Once lease expires at 2100, available returns safely capped at new capacity 30!
    assert_eq!(e.commit_lease("l-hold", 2100), Err(QuotaError::LeaseExpired));
    assert_eq!(e.available("t1").unwrap(), 30);
}
`);
  }
  return blocks.join('\n');
}
