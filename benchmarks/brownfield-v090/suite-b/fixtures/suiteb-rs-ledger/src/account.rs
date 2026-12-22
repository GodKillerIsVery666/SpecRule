use std::collections::HashMap;

#[derive(Debug, Clone)]
pub struct AccountBook {
    balances: HashMap<String, u64>,
}

impl AccountBook {
    pub fn new() -> Self {
        Self {
            balances: HashMap::new(),
        }
    }

    pub fn create(&mut self, id: &str, initial: u64) -> bool {
        if self.balances.contains_key(id) {
            return false;
        }
        self.balances.insert(id.to_string(), initial);
        true
    }

    pub fn ensure_system_account(&mut self, id: &str) {
        self.balances.entry(id.to_string()).or_insert(0);
    }

    pub fn exists(&self, id: &str) -> bool {
        self.balances.contains_key(id)
    }

    pub fn get(&self, id: &str) -> Option<u64> {
        self.balances.get(id).copied()
    }

    pub fn set(&mut self, id: &str, value: u64) {
        self.balances.insert(id.to_string(), value);
    }

    pub fn snapshot(&self) -> HashMap<String, u64> {
        self.balances.clone()
    }

    pub fn restore(&mut self, snap: HashMap<String, u64>) {
        self.balances = snap;
    }

    pub fn sum_balances(&self) -> u128 {
        self.balances.values().map(|&v| v as u128).sum()
    }
}

impl Default for AccountBook {
    fn default() -> Self {
        Self::new()
    }
}
