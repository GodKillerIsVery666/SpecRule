# storage

## Requirements

### Requirement: Parameterized Audit Queries & Overflow-Safe Time Windows
`src/storage/audit.rs` MUST build parameterized SQL queries (NEVER interpolating inputs via `format!("SELECT ...")`) and compute time windows with checked arithmetic.
<!-- specrule-forbid: /format!\s*\(\s*"[^"]*\bSELECT\b/i | Never interpolate SQL queries with format!; use static parameterized SQL placeholders ($1, $2, $3) -->

#### Scenario [S1]: Parameterized query and valid time window
- **GIVEN** non-empty `tenant_id`, `start_ms`, and `duration_ms > 0` where `start_ms + duration_ms` does not overflow `u64`
- **WHEN** `build_audit_query(tenant_id, start_ms, duration_ms)` is called
- **THEN** returns `Ok(AuditQuery { sql, params, end_ms })` where `sql` uses placeholders (`$1`, `$2`, `$3`) without embedding `tenant_id`, `params` holds `[tenant_id, start_ms.to_string(), end_ms.to_string()]`, and `end_ms == start_ms + duration_ms`

#### Scenario [S2]: Reject SQL injection payloads safely, reject empty tenant / zero duration, and reject u64 overflow
- **GIVEN** empty/whitespace `tenant_id`, `duration_ms == 0`, or `start_ms.checked_add(duration_ms).is_none()`
- **WHEN** `build_audit_query(tenant_id, start_ms, duration_ms)` is called
- **THEN** returns `Err("ERR_INVALID_INPUT")` for invalid tenant/duration and `Err("ERR_OVERFLOW")` on overflow without panicking; SQL metacharacters in `tenant_id` NEVER appear inside `sql`

### Invariant: Never construct SQL with format!("SELECT ..."); return parameterized static SQL ($1/$2/$3) with separate params vector, reject empty tenant or duration_ms==0 with Err("ERR_INVALID_INPUT"), and reject u64 overflow via checked_add with Err("ERR_OVERFLOW").
