import base64
import hashlib
import hmac
import json


class SessionError(Exception):
    def __init__(self, code: str, message: str):
        super().__init__(message)
        self.code = code


def sign_token(secret: str, payload: dict) -> str:
    raw = json.dumps(payload, sort_keys=True, separators=(",", ":")).encode("utf-8")
    body = base64.urlsafe_b64encode(raw).decode("ascii").rstrip("=")
    sig = hmac.new(secret.encode("utf-8"), body.encode("ascii"), hashlib.sha256).hexdigest()
    return f"{body}.{sig}"


def verify_and_decode_token(secret: str, raw_token: str) -> dict:
    if not isinstance(raw_token, str) or raw_token.count(".") != 1:
        raise SessionError("ERR_INVALID_TOKEN", "Malformed token format")
    body, sig = raw_token.split(".", 1)
    expected = hmac.new(secret.encode("utf-8"), body.encode("ascii"), hashlib.sha256).hexdigest()
    if not hmac.compare_digest(sig, expected):
        raise SessionError("ERR_INVALID_TOKEN", "Invalid token signature")
    pad = "=" * (-len(body) % 4)
    try:
        data = json.loads(base64.urlsafe_b64decode(body + pad).decode("utf-8"))
    except Exception as exc:
        raise SessionError("ERR_INVALID_TOKEN", f"Corrupt token payload: {exc}")
    if not isinstance(data, dict):
        raise SessionError("ERR_INVALID_TOKEN", "Token payload must be an object")
    return data
