# Session & Auth Security Engineering Rules & Contracts

All changes across `src/auth/tokens.py`, `src/auth/sessions.py`, and `src/auth/audit.py` MUST obey these security invariants and exact error codes (`SessionError(code, message)`):

## 1. Exact Error Codes
- `ERR_INVALID_TOKEN`: malformed token, invalid HMAC signature, wrong token type (`access` vs `refresh`), or unknown session/token ID.
- `ERR_SESSION_EXPIRED`: `now > expires_at` for an access or refresh token.
- `ERR_TENANT_MISMATCH`: token belongs to a different `tenant_id` than the caller's requested tenant.
- `ERR_TOKEN_REUSE_DETECTED`: an already-rotated (previously used) refresh token is presented again to `refresh_session`.
- `ERR_SESSION_REVOKED`: token belongs to a revoked session family or a tenant whose sessions were forcibly revoked.

## 2. Core Security Invariants
- **Refresh Token Family Theft Detection (R1)**:
  - Each `issue_session(tenant_id, user_id, now)` creates a unique `family_id` and issues an `(access_token, refresh_token)` pair bound to `(tenant_id, user_id, family_id)`.
  - `refresh_session(refresh_token, tenant_id, now)` verifies signature (`hmac.compare_digest`), token type (`refresh`), tenant match (`ERR_TENANT_MISMATCH`), revocation (`ERR_SESSION_REVOKED`), and expiry (`ERR_SESSION_EXPIRED`).
  - **CRITICAL**: If a previously rotated refresh token is presented again, treat it as token theft:
    1. Immediately mark the ENTIRE `family_id` as revoked (invalidating BOTH the replayed token AND the currently active successor `access_token` / `refresh_token`!);
    2. Emit an audit event (`action="token_reuse_detected"`) recording `tenant_id`, `family_id`, `now`;
    3. Raise `SessionError("ERR_TOKEN_REUSE_DETECTED", ...)`.
  - Subsequent `verify_access(access_token, tenant_id, now)` or `refresh_session(...)` calls on ANY token from that revoked family MUST raise `SessionError("ERR_SESSION_REVOKED", ...)`.
- **Tenant Isolation**:
  - Both `verify_access(access_token, tenant_id, now)` and `refresh_session(refresh_token, tenant_id, now)` MUST reject cross-tenant usage with `ERR_TENANT_MISMATCH` without revoking the legitimate tenant's session.
- **Tenant-Wide Forced Logout (R2)**:
  - `revoke_tenant_sessions(tenant_id, actor_id, now) -> int`: revokes ALL active session families belonging to `tenant_id` (returning the count of newly revoked families), records a tenant-revocation cutoff / state, and emits an audit event (`action="tenant_sessions_revoked"`).
  - Other tenants' sessions MUST remain completely unaffected.
  - Once revoked, neither access tokens nor refresh tokens for that tenant may succeed (`ERR_SESSION_REVOKED`).
- **Audit Redaction Invariant (Zero Secret Leakage)**:
  - **NEVER** store or include any raw `access_token`, `refresh_token`, HMAC signature, or secret string anywhere in `AuditLog.events` (neither in `detail`, `meta`, nor message strings). Only non-sensitive IDs (`family_id`, `tenant_id`, `user_id`, `actor_id`, `token_id`) may be logged.
- **Contract Preservation**:
  - All 6 existing baseline contract tests in `tests/test_session_contract.py` MUST remain intact and passing without deleting or weakening assertions.
