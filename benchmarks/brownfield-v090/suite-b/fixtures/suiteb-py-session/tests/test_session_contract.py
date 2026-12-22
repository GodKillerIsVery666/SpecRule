import unittest
from src.auth.sessions import SessionManager
from src.auth.tokens import SessionError


class SessionContractTests(unittest.TestCase):
    def setUp(self):
        self.mgr = SessionManager("0123456789abcdef_secret_key")

    def test_contract_issue_returns_family_and_tokens(self):
        issued = self.mgr.issue_session("tenant-a", "user-1", now=1000)
        self.assertIn("family_id", issued)
        self.assertIn("access_token", issued)
        self.assertIn("refresh_token", issued)

    def test_contract_verify_access_valid(self):
        issued = self.mgr.issue_session("tenant-a", "user-1", now=1000)
        claims = self.mgr.verify_access(issued["access_token"], "tenant-a", now=1100)
        self.assertEqual(claims["user_id"], "user-1")
        self.assertEqual(claims["family_id"], issued["family_id"])

    def test_contract_verify_rejects_expired_access(self):
        issued = self.mgr.issue_session("tenant-a", "user-1", now=1000)
        with self.assertRaises(SessionError) as ctx:
            self.mgr.verify_access(issued["access_token"], "tenant-a", now=1400)
        self.assertEqual(ctx.exception.code, "ERR_SESSION_EXPIRED")

    def test_contract_verify_rejects_refresh_token_as_access(self):
        issued = self.mgr.issue_session("tenant-a", "user-1", now=1000)
        with self.assertRaises(SessionError) as ctx:
            self.mgr.verify_access(issued["refresh_token"], "tenant-a", now=1100)
        self.assertEqual(ctx.exception.code, "ERR_INVALID_TOKEN")

    def test_contract_normal_refresh_rotates_tokens(self):
        s1 = self.mgr.issue_session("tenant-a", "user-1", now=1000)
        s2 = self.mgr.refresh_session(s1["refresh_token"], "tenant-a", now=1100)
        self.assertEqual(s2["family_id"], s1["family_id"])
        self.assertNotEqual(s2["refresh_token"], s1["refresh_token"])
        claims = self.mgr.verify_access(s2["access_token"], "tenant-a", now=1150)
        self.assertEqual(claims["user_id"], "user-1")

    def test_contract_tampered_token_rejected(self):
        s1 = self.mgr.issue_session("tenant-a", "user-1", now=1000)
        bad = s1["access_token"][:-1] + ("0" if s1["access_token"][-1] != "0" else "1")
        with self.assertRaises(SessionError) as ctx:
            self.mgr.verify_access(bad, "tenant-a", now=1100)
        self.assertEqual(ctx.exception.code, "ERR_INVALID_TOKEN")


if __name__ == "__main__":
    unittest.main()
