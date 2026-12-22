export class ExportError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'ExportError';
    this.code = code;
  }
}

export function listTenantUserIds(users, tenantId) {
  return users.filter((u) => u.tenantId === tenantId).map((u) => u.id);
}
