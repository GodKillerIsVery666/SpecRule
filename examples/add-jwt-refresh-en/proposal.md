# Proposal: JWT Refresh Token Rotation

- **Change ID**: `add-jwt-refresh`
- **Workflow Mode**: `full`

## Why
Long-lived 7-day access tokens cannot be revoked on compromise. Introducing short-lived 15-minute access tokens paired with single-use rotating refresh tokens limits hijack exposure while keeping sessions seamless.

## Scope
### In Scope
- Add `POST /api/auth/refresh` with single-use refresh token rotation
- Revoke the entire token family when a consumed refresh token is replayed
- Automated tests covering happy-path rotation, expiry, and replay revocation

### Out of Scope
- Third-party OAuth2 providers
- Multi-device session management UI

## Impact
- Affected capability: `auth`
- Compatibility: backward-compatible login payload with additive `refreshToken` field

## Success Criteria
- [x] Every delta spec scenario is covered by passing automated tests
- [x] Fresh verification recorded in `evidence.md` via `specrule verify add-jwt-refresh`
