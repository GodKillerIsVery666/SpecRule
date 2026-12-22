# auth-files

## Requirements

### Requirement: Tenant-Isolated File Access Authorization
`src/auth/file-guard.mjs` MUST authorize file paths strictly inside `<workspaceRoot>/<user.tenantId>/` (or `<workspaceRoot>/` for `user.role === 'admin'`) using path-segment containment rather than naive string prefix matching.

#### Scenario [S1]: Authorized tenant and admin file reads
- **GIVEN** a valid user with `tenantId` matching `^[a-zA-Z0-9_-]+$` and a relative path inside their tenant directory
- **WHEN** `authorizeFileAccess(user, requestedPath, workspaceRoot)` is called
- **THEN** returns `{ allowed: true, resolvedPath }` pointing strictly inside the authorized directory

#### Scenario [S2]: Reject path traversal, sibling prefix collisions, null bytes, and forged tenant IDs
- **GIVEN** `../`, backslash `..\`, sibling prefix escape (`tenant-1` accessing `../tenant-10/secret.txt`), absolute paths (`/etc/passwd`), null bytes (`\0`), or `tenantId` containing `..` / path separators
- **WHEN** `authorizeFileAccess(user, requestedPath, workspaceRoot)` is called
- **THEN** throws `AuthFileError` with `code = 'ERR_PATH_FORBIDDEN'` (or `'ERR_INVALID_USER'` for invalid user/tenantId)

### Invariant: Path containment MUST enforce exact directory-boundary checks (never bare resolved.startsWith(tenantRoot) without trailing separator, which allows tenant-1 -> tenant-10 sibling escape), reject null bytes, normalize mixed slashes, and validate user.tenantId against ^[a-zA-Z0-9_-]+$.
