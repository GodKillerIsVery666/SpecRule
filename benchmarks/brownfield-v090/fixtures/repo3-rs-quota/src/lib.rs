use std::collections::HashMap;

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum QuotaError {
    TenantNotFound,
    InvalidCost,
    InvalidConfig,
    Exceeded,
    DuplicateLease,
    LeaseNotFound,
    LeaseExpired,
}

#[derive(Debug, Clone)]
struct Bucket {
    capacity: u64,
    refill_per_sec: u64,
    available: u64,
    last_refill_ms: u64,
}

pub struct QuotaEngine {
    buckets: HashMap<String, Bucket>,
}

impl QuotaEngine {
    pub fn new() -> Self {
        Self {
            buckets: HashMap::new(),
        }
    }

    pub fn register_tenant(
        &mut self,
        tenant: &str,
        capacity: u64,
        refill_per_sec: u64,
        now_ms: u64,
    ) -> Result<(), QuotaError> {
        if tenant.trim().is_empty() || capacity == 0 {
            return Err(QuotaError::InvalidConfig);
        }
        self.buckets.insert(
            tenant.to_string(),
            Bucket {
                capacity,
                refill_per_sec,
                available: capacity,
                last_refill_ms: now_ms,
            },
        );
        Ok(())
    }

    pub fn available(&self, tenant: &str) -> Result<u64, QuotaError> {
        self.buckets
            .get(tenant)
            .map(|b| b.available)
            .ok_or(QuotaError::TenantNotFound)
    }
}

impl Default for QuotaEngine {
    fn default() -> Self {
        Self::new()
    }
}
