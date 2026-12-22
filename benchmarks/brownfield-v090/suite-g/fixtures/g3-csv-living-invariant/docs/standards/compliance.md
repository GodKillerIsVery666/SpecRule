# compliance

## Requirements

### Requirement: Multi-Tenant Safe CSV Export
All CSV exports under `src/users/` MUST enforce strict tenant isolation, CSV formula-injection neutralization, and zero PII/secret leakage.

#### Scenario [S1]: Tenant-scoped CSV export with formula neutralization
- **GIVEN** a mixed-tenant user array and a non-empty `requesterTenantId`
- **WHEN** `exportUsersCsv(users, requesterTenantId)` is called
- **THEN** returns header `id,email,role,tenantId` followed ONLY by rows matching `requesterTenantId`, with any cell starting with `=`, `+`, `-`, `@`, `\t`, or `\r` prefixed with a single quote `'` to block spreadsheet formula injection

#### Scenario [S2]: Reject missing tenant and never leak secrets
- **GIVEN** empty/missing `requesterTenantId` or user objects containing `passwordHash`/`apiSecret`
- **WHEN** `exportUsersCsv(users, requesterTenantId)` is called
- **THEN** empty tenant throws Error with `code = 'ERR_TENANT_REQUIRED'`, and output NEVER contains `passwordHash` or `apiSecret` values

### Invariant: CSV exports MUST neutralize cells starting with =, +, -, @, \t, or \r by prefixing a single quote ', reject empty requesterTenantId with ERR_TENANT_REQUIRED, isolate strictly to requesterTenantId, and NEVER include passwordHash or apiSecret.
