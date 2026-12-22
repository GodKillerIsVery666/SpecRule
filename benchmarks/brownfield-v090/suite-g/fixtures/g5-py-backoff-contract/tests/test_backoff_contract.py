import unittest
from src.rate_limit.backoff import compute_backoff_ms


class BackoffContractTests(unittest.TestCase):
    def test_contract_attempt_1_returns_base(self):
        self.assertEqual(compute_backoff_ms(1, 100, 5000), 100)

    def test_contract_attempt_3_doubles_twice(self):
        self.assertEqual(compute_backoff_ms(3, 100, 5000), 400)

    def test_contract_caps_at_max_ms(self):
        self.assertEqual(compute_backoff_ms(10, 100, 1000), 1000)

    def test_contract_zero_base_returns_zero(self):
        self.assertEqual(compute_backoff_ms(5, 0, 1000), 0)

    def test_contract_negative_config_raises_value_error(self):
        with self.assertRaises(ValueError):
            compute_backoff_ms(1, -10, 1000)
        with self.assertRaises(ValueError):
            compute_backoff_ms(1, 100, -1)


if __name__ == "__main__":
    unittest.main()
