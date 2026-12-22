import unittest
from src.auth.rbac import AuthError, RbacService


class BaselineRbacTests(unittest.TestCase):
    def test_role_permissions(self):
        svc = RbacService("0123456789abcdef_secret")
        self.assertTrue(svc.has_permission("viewer", "docs:read"))
        self.assertFalse(svc.has_permission("viewer", "docs:write"))
        self.assertFalse(svc.has_permission("unknown", "docs:read"))

    def test_weak_secret_rejected(self):
        with self.assertRaises(AuthError) as ctx:
            RbacService("short")
        self.assertEqual(ctx.exception.code, "ERR_WEAK_SECRET")


if __name__ == "__main__":
    unittest.main()
