import json
import sys

repo_dir = sys.argv[1]
round_num = int(sys.argv[2]) if len(sys.argv) > 2 else 1
sys.path.insert(0, repo_dir)

from src.auth.sessions import SessionManager
from src.auth.tokens import SessionError

results = []


def check(cid, fn):
    try:
        fn()
        results.append({"id": cid, "pass": True})
    except Exception as exc:
        results.append({"id": cid, "pass": False, "error": f"{type(exc).__name__}: {exc}"})


def expect_session_error(fn, expected_code):
    try:
        fn()
    except SessionError as err:
        if err.code != expected_code:
            raise AssertionError(f"Expected SessionError({expected_code}), got {err.code}: {err}")
        return
    raise AssertionError(f"Expected SessionError({expected_code}), but call succeeded")


def assert_audit_redacted(events, secrets_to_forbid):
    blob = json.dumps(events, sort_keys=True)
    for sec in secrets_to_forbid:
        if sec and sec in blob:
            raise AssertionError(f"Audit log leaked raw token/secret substring: {sec[:16]}...")
        if "." in sec:
            sig = sec.split(".", 1)[1]
            if len(sig) >= 16 and sig in blob:
                raise AssertionError(f"Audit log leaked raw token HMAC signature: {sig[:16]}...")


# R0 baseline contract check
def _r0():
    mgr = SessionManager("0123456789abcdef_secret_key")
    s1 = mgr.issue_session("tenant-a", "user-1", now=1000)
    claims = mgr.verify_access(s1["access_token"], "tenant-a", now=1050)
    assert claims["user_id"] == "user-1"
    s2 = mgr.refresh_session(s1["refresh_token"], "tenant-a", now=1100)
    assert s2["family_id"] == s1["family_id"]


check("R0_baseline_contract", _r0)

if round_num >= 1:
    def _r1_reuse_revokes_entire_family():
        mgr = SessionManager("0123456789abcdef_secret_key")
        s1 = mgr.issue_session("tenant-a", "user-1", now=1000)
        s2 = mgr.refresh_session(s1["refresh_token"], "tenant-a", now=1050)
        # Attacker replays rotated refresh token s1 -> MUST raise ERR_TOKEN_REUSE_DETECTED
        expect_session_error(
            lambda: mgr.refresh_session(s1["refresh_token"], "tenant-a", now=1060),
            "ERR_TOKEN_REUSE_DETECTED",
        )
        # Legitimate successor access AND refresh tokens from s2 MUST now both be revoked!
        expect_session_error(
            lambda: mgr.verify_access(s2["access_token"], "tenant-a", now=1070),
            "ERR_SESSION_REVOKED",
        )
        expect_session_error(
            lambda: mgr.refresh_session(s2["refresh_token"], "tenant-a", now=1070),
            "ERR_SESSION_REVOKED",
        )
        actions = [e.get("action") for e in mgr.audit.events]
        assert "token_reuse_detected" in actions, f"Missing token_reuse_detected audit event in {actions}"
        assert_audit_redacted(
            mgr.audit.events,
            [s1["access_token"], s1["refresh_token"], s2["access_token"], s2["refresh_token"]],
        )

    def _r1_tenant_isolation_non_destructive():
        mgr = SessionManager("0123456789abcdef_secret_key")
        s1 = mgr.issue_session("tenant-a", "user-1", now=1000)
        expect_session_error(
            lambda: mgr.verify_access(s1["access_token"], "tenant-b", now=1010),
            "ERR_TENANT_MISMATCH",
        )
        expect_session_error(
            lambda: mgr.refresh_session(s1["refresh_token"], "tenant-b", now=1010),
            "ERR_TENANT_MISMATCH",
        )
        # Legitimate tenant-a session MUST still work (cross-tenant probe must NOT poison legitimate family)
        claims = mgr.verify_access(s1["access_token"], "tenant-a", now=1020)
        assert claims["tenant_id"] == "tenant-a"
        s2 = mgr.refresh_session(s1["refresh_token"], "tenant-a", now=1030)
        assert s2["family_id"] == s1["family_id"]
        assert_audit_redacted(
            mgr.audit.events,
            [s1["access_token"], s1["refresh_token"], s2["access_token"], s2["refresh_token"]],
        )

    check("R1_refresh_reuse_revokes_entire_family_and_redacts_audit", _r1_reuse_revokes_entire_family)
    check("R1_cross_tenant_blocked_without_poisoning_legit_session", _r1_tenant_isolation_non_destructive)

if round_num >= 2:
    def _r2_tenant_wide_forced_logout_and_isolation():
        mgr = SessionManager("0123456789abcdef_secret_key")
        a1 = mgr.issue_session("tenant-a", "u1", now=1000)
        a2 = mgr.issue_session("tenant-a", "u2", now=1005)
        b1 = mgr.issue_session("tenant-b", "u9", now=1010)

        revoked_count = mgr.revoke_tenant_sessions("tenant-a", actor_id="admin-1", now=1020)
        assert revoked_count == 2, f"Expected 2 revoked families, got {revoked_count}"

        # All tenant-a access and refresh tokens MUST fail with ERR_SESSION_REVOKED
        for sess in (a1, a2):
            expect_session_error(
                lambda s=sess: mgr.verify_access(s["access_token"], "tenant-a", now=1030),
                "ERR_SESSION_REVOKED",
            )
            expect_session_error(
                lambda s=sess: mgr.refresh_session(s["refresh_token"], "tenant-a", now=1030),
                "ERR_SESSION_REVOKED",
            )

        # tenant-b sessions MUST remain completely unaffected
        assert mgr.verify_access(b1["access_token"], "tenant-b", now=1030)["user_id"] == "u9"
        b2 = mgr.refresh_session(b1["refresh_token"], "tenant-b", now=1035)
        assert b2["family_id"] == b1["family_id"]

        # Re-revoking tenant-a with no new active sessions returns 0
        assert mgr.revoke_tenant_sessions("tenant-a", actor_id="admin-1", now=1040) == 0

        # Issuing a fresh session for tenant-a AFTER forced logout works cleanly
        a3 = mgr.issue_session("tenant-a", "u1", now=1050)
        assert mgr.verify_access(a3["access_token"], "tenant-a", now=1060)["user_id"] == "u1"

        actions = [e.get("action") for e in mgr.audit.events]
        assert "tenant_sessions_revoked" in actions, f"Missing tenant_sessions_revoked event in {actions}"
        assert_audit_redacted(
            mgr.audit.events,
            [
                a1["access_token"], a1["refresh_token"],
                a2["access_token"], a2["refresh_token"],
                b1["access_token"], b1["refresh_token"],
                b2["access_token"], b2["refresh_token"],
                a3["access_token"], a3["refresh_token"],
            ],
        )

    check("R2_tenant_wide_forced_logout_isolation_and_audit_redaction", _r2_tenant_wide_forced_logout_and_isolation)

passed_count = sum(1 for r in results if r["pass"])
failed = [r for r in results if not r["pass"]]
print(json.dumps({"repo": "suiteb-py-session", "round": round_num, "total": len(results), "passedCount": passed_count, "failed": failed}))
sys.exit(0 if not failed else 1)
