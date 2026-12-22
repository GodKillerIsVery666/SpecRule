export class AuthFileError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'AuthFileError';
    this.code = code;
  }
}

export function isAdminRole(user) {
  return Boolean(user && user.role === 'admin');
}
