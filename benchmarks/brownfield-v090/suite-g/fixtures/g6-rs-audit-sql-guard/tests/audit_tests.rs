use g6_audit_storage::storage::audit::normalize_tenant_id;

#[test]
fn contract_normalize_tenant_id() {
    assert_eq!(normalize_tenant_id("  acme  "), Some("acme".to_string()));
    assert_eq!(normalize_tenant_id("   "), None);
}
