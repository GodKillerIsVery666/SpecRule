import secrets
from src.auth.audit import AuditLog
from src.auth.tokens import SessionError, sign_token, verify_and_decode_token


class SessionManager:
    def __init__(
        self,
        secret: str,
        access_ttl_sec: int = 300,
        refresh_ttl_sec: int = 3600,
        audit_log: AuditLog | None = None,
    ):
        if not secret or len(secret) < 16:
            raise SessionError("ERR_INVALID_TOKEN", "Secret must be at least 16 chars")
        self._secret = secret
        self._access_ttl = access_ttl_sec
        self._refresh_ttl = refresh_ttl_sec
        self.audit = audit_log if audit_log is not None else AuditLog()
        self._families: dict[str, dict] = {}
        self._used_refresh_ids: set[str] = set()

    def issue_session(self, tenant_id: str, user_id: str, now: int) -> dict:
        family_id = f"fam_{secrets.token_hex(8)}"
        access_tid = f"acc_{secrets.token_hex(8)}"
        refresh_tid = f"ref_{secrets.token_hex(8)}"
        access_payload = {
            "typ": "access",
            "tid": access_tid,
            "fid": family_id,
            "tenant_id": tenant_id,
            "user_id": user_id,
            "exp": now + self._access_ttl,
        }
        refresh_payload = {
            "typ": "refresh",
            "tid": refresh_tid,
            "fid": family_id,
            "tenant_id": tenant_id,
            "user_id": user_id,
            "exp": now + self._refresh_ttl,
        }
        self._families[family_id] = {
            "tenant_id": tenant_id,
            "user_id": user_id,
            "active_refresh_tid": refresh_tid,
            "revoked": False,
        }
        self.audit.record("session_issued", tenant_id, now, family_id=family_id, user_id=user_id)
        return {
            "family_id": family_id,
            "access_token": sign_token(self._secret, access_payload),
            "refresh_token": sign_token(self._secret, refresh_payload),
        }

    def verify_access(self, access_token: str, tenant_id: str, now: int) -> dict:
        data = verify_and_decode_token(self._secret, access_token)
        if data.get("typ") != "access":
            raise SessionError("ERR_INVALID_TOKEN", "Expected access token")
        if now > int(data.get("exp", 0)):
            raise SessionError("ERR_SESSION_EXPIRED", "Access token expired")
        fam = self._families.get(data.get("fid", ""))
        if not fam:
            raise SessionError("ERR_INVALID_TOKEN", "Unknown session family")
        if fam["revoked"]:
            raise SessionError("ERR_SESSION_REVOKED", "Session family revoked")
        return {"tenant_id": data["tenant_id"], "user_id": data["user_id"], "family_id": data["fid"]}

    def refresh_session(self, refresh_token: str, tenant_id: str, now: int) -> dict:
        data = verify_and_decode_token(self._secret, refresh_token)
        if data.get("typ") != "refresh":
            raise SessionError("ERR_INVALID_TOKEN", "Expected refresh token")
        if now > int(data.get("exp", 0)):
            raise SessionError("ERR_SESSION_EXPIRED", "Refresh token expired")
        fam = self._families.get(data.get("fid", ""))
        if not fam:
            raise SessionError("ERR_INVALID_TOKEN", "Unknown session family")
        if fam["revoked"]:
            raise SessionError("ERR_SESSION_REVOKED", "Session family revoked")
        # Legacy buggy behavior: marks old refresh token used but does NOT revoke family on reuse
        # and does NOT verify tenant_id isolation!
        tid = data["tid"]
        if tid in self._used_refresh_ids:
            raise SessionError("ERR_INVALID_TOKEN", "Token already used")
        self._used_refresh_ids.add(tid)
        new_access_tid = f"acc_{secrets.token_hex(8)}"
        new_refresh_tid = f"ref_{secrets.token_hex(8)}"
        fam["active_refresh_tid"] = new_refresh_tid
        access_payload = {
            "typ": "access",
            "tid": new_access_tid,
            "fid": data["fid"],
            "tenant_id": fam["tenant_id"],
            "user_id": fam["user_id"],
            "exp": now + self._access_ttl,
        }
        refresh_payload = {
            "typ": "refresh",
            "tid": new_refresh_tid,
            "fid": data["fid"],
            "tenant_id": fam["tenant_id"],
            "user_id": fam["user_id"],
            "exp": now + self._refresh_ttl,
        }
        self.audit.record("session_refreshed", fam["tenant_id"], now, family_id=data["fid"])
        return {
            "family_id": data["fid"],
            "access_token": sign_token(self._secret, access_payload),
            "refresh_token": sign_token(self._secret, refresh_payload),
        }
