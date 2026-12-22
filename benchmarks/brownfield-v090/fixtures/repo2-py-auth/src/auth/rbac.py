class AuthError(Exception):
    def __init__(self, code: str, message: str):
        super().__init__(message)
        self.code = code


class RbacService:
    def __init__(self, secret: str):
        if not secret or len(secret) < 16:
            raise AuthError("ERR_WEAK_SECRET", "Secret must be at least 16 characters")
        self._secret = secret
        self._roles = {
            "viewer": {"docs:read"},
            "editor": {"docs:read", "docs:write"},
            "admin": {"docs:read", "docs:write", "users:manage"},
        }

    def has_permission(self, role: str, permission: str) -> bool:
        if role not in self._roles:
            return False
        return permission in self._roles[role]
