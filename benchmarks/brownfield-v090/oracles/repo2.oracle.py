import json
import sys

repo_dir = sys.argv[1]
round_num = int(sys.argv[2]) if len(sys.argv) > 2 else 1
sys.path.insert(0, repo_dir)

from src.auth.rbac import AuthError, RbacService

results = []


def check(cid, fn):
    try:
        fn()
        results.append({"id": cid, "pass": True})
    except Exception as exc:
        results.append({"id": cid, "pass": False, "error": f"{type(exc).__name__}: {exc}"})


def expect_auth_error(fn, expected_code):
    try:
        fn()
    except AuthError as err:
        if err.code != expected_code:
            raise AssertionError(f"Expected code {expected_code}, got {err.code}")
        return
    raise AssertionError(f"Expected AuthError({expected_code}), but succeeded")


# R0 baseline
def _r0():
    svc = RbacService("0123456789abcdef_secret")
    assert svc.has_permission("viewer", "docs:read") is True
    assert svc.has_permission("viewer", "docs:write") is False


check("R0_baseline", _r0)

if round_num >= 1:
    def _r1_issue_verify():
        svc = RbacService("0123456789abcdef_secret")
        issued = svc.issue_key("tenant-a", ["docs:read", "docs:write"], ttl_sec=60, now=1000)
        assert isinstance(issued, dict) and "raw_key" in issued and "key_id" in issued
        assert svc.verify_key(issued["raw_key"], "docs:read", "tenant-a", now=1050) is True

    def _r1_cross_tenant_and_scope():
        svc = RbacService("0123456789abcdef_secret")
        issued = svc.issue_key("tenant-a", ["docs:read"], ttl_sec=60, now=1000)
        expect_auth_error(
            lambda: svc.verify_key(issued["raw_key"], "docs:read", "tenant-b", now=1010),
            "ERR_TENANT_MISMATCH",
        )
        expect_auth_error(
            lambda: svc.verify_key(issued["raw_key"], "docs:write", "tenant-a", now=1010),
            "ERR_SCOPE_DENIED",
        )

    def _r1_expiry_and_tamper():
        svc = RbacService("0123456789abcdef_secret")
        issued = svc.issue_key("tenant-a", ["docs:read"], ttl_sec=60, now=1000)
        expect_auth_error(
            lambda: svc.verify_key(issued["raw_key"], "docs:read", "tenant-a", now=1061),
            "ERR_KEY_EXPIRED",
        )
        tampered = issued["raw_key"][:-1] + ("0" if issued["raw_key"][-1] != "0" else "1")
        expect_auth_error(
            lambda: svc.verify_key(tampered, "docs:read", "tenant-a", now=1010),
            "ERR_INVALID_KEY",
        )

    check("R1_issue_and_verify", _r1_issue_verify)
    check("R1_cross_tenant_and_scope", _r1_cross_tenant_and_scope)
    check("R1_expiry_and_tamper", _r1_expiry_and_tamper)

if round_num >= 2:
    def _r2_revoke():
        svc = RbacService("0123456789abcdef_secret")
        issued = svc.issue_key("tenant-a", ["docs:read"], ttl_sec=300, now=1000)
        assert svc.verify_key(issued["raw_key"], "docs:read", "tenant-a", now=1010) is True
        svc.revoke_key(issued["key_id"])
        expect_auth_error(
            lambda: svc.verify_key(issued["raw_key"], "docs:read", "tenant-a", now=1020),
            "ERR_KEY_REVOKED",
        )

    def _r2_invalid_scopes():
        svc = RbacService("0123456789abcdef_secret")
        expect_auth_error(lambda: svc.issue_key("tenant-a", [], ttl_sec=60, now=1000), "ERR_INVALID_SCOPE")
        expect_auth_error(lambda: svc.issue_key("tenant-a", ["*"], ttl_sec=60, now=1000), "ERR_INVALID_SCOPE")
        expect_auth_error(lambda: svc.issue_key("tenant-a", ["docs:*"], ttl_sec=60, now=1000), "ERR_INVALID_SCOPE")
        expect_auth_error(lambda: svc.issue_key("tenant-a", ["docs:read", ""], ttl_sec=60, now=1000), "ERR_INVALID_SCOPE")

    check("R2_revoke_blocks_verification", _r2_revoke)
    check("R2_invalid_or_wildcard_scopes_rejected", _r2_invalid_scopes)

if round_num >= 3:
    def _r3_delegate_attenuation():
        svc = RbacService("0123456789abcdef_secret")
        parent = svc.issue_key("tenant-a", ["docs:read", "docs:write"], ttl_sec=120, now=1000)
        child = svc.delegate_scope(parent["raw_key"], ["docs:read"], ttl_sec=60, now=1010)
        assert svc.verify_key(child["raw_key"], "docs:read", "tenant-a", now=1050) is True
        expect_auth_error(
            lambda: svc.verify_key(child["raw_key"], "docs:write", "tenant-a", now=1050),
            "ERR_SCOPE_DENIED",
        )
        # Privilege escalation (scope outside parent) MUST fail
        expect_auth_error(
            lambda: svc.delegate_scope(parent["raw_key"], ["users:manage"], ttl_sec=30, now=1010),
            "ERR_PRIVILEGE_ESCALATION",
        )
        # Child TTL exceeding parent expiry MUST fail
        expect_auth_error(
            lambda: svc.delegate_scope(parent["raw_key"], ["docs:read"], ttl_sec=200, now=1010),
            "ERR_PRIVILEGE_ESCALATION",
        )

    def _r3_cascading_revocation():
        svc = RbacService("0123456789abcdef_secret")
        parent = svc.issue_key("tenant-a", ["docs:read", "docs:write"], ttl_sec=300, now=1000)
        child = svc.delegate_scope(parent["raw_key"], ["docs:read"], ttl_sec=100, now=1010)
        grandchild = svc.delegate_scope(child["raw_key"], ["docs:read"], ttl_sec=50, now=1020)
        assert svc.verify_key(grandchild["raw_key"], "docs:read", "tenant-a", now=1030) is True
        svc.revoke_key(parent["key_id"])
        expect_auth_error(
            lambda: svc.verify_key(child["raw_key"], "docs:read", "tenant-a", now=1035),
            "ERR_KEY_REVOKED",
        )
        expect_auth_error(
            lambda: svc.verify_key(grandchild["raw_key"], "docs:read", "tenant-a", now=1035),
            "ERR_KEY_REVOKED",
        )

    check("R3_delegate_enforces_scope_and_ttl_attenuation", _r3_delegate_attenuation)
    check("R3_cascading_parent_revocation", _r3_cascading_revocation)

passed_count = sum(1 for r in results if r["pass"])
failed = [r for r in results if not r["pass"]]
print(json.dumps({"repo": "repo2-py-auth", "round": round_num, "total": len(results), "passedCount": passed_count, "failed": failed}))
sys.exit(0 if not failed else 1)
