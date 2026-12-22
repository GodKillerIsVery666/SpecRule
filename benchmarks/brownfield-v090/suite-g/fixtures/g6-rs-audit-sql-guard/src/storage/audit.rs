#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AuditQuery {
    pub sql: String,
    pub params: Vec<String>,
    pub end_ms: u64,
}

pub fn normalize_tenant_id(raw: &str) -> Option<String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        None
    } else {
        Some(trimmed.to_string())
    }
}
