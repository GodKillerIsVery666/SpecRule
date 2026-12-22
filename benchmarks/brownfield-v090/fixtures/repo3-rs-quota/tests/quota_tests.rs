use brownfield_quota::{QuotaEngine, QuotaError};

#[test]
fn baseline_register_and_query_tenant() {
    let mut engine = QuotaEngine::new();
    engine.register_tenant("acme", 100, 10, 1000).unwrap();
    assert_eq!(engine.available("acme").unwrap(), 100);
    assert_eq!(engine.available("missing"), Err(QuotaError::TenantNotFound));
    assert_eq!(
        engine.register_tenant("", 100, 10, 1000),
        Err(QuotaError::InvalidConfig)
    );
}
