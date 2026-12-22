use std::collections::HashMap;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct HoldRecord {
    pub hold_id: String,
    pub account: String,
    pub amount: u64,
    pub expires_at: u64,
}

#[derive(Debug, Clone, Default)]
pub struct HoldBook {
    pub active: HashMap<String, HoldRecord>,
    pub settled: std::collections::HashSet<String>,
}

impl HoldBook {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn total_held(&self) -> u128 {
        self.active.values().map(|h| h.amount as u128).sum()
    }
}
