# reliability

## Requirements

### Requirement: Bounded O(1) Exponential Backoff
`src/rate_limit/backoff.py` MUST compute capped exponential backoff without constructing unbounded powers of 2 (`2 ** attempt` / `pow(2, attempt)`), avoiding CPU/memory DoS on huge attempt counts.
<!-- specrule-forbid: /\b(?:2\s*\*\*|pow\s*\(\s*2\s*,)/ | Never compute unbounded 2**attempt; cap exponent/bit-length before shifting -->

#### Scenario [S1]: Standard backoff and zero/negative attempts
- **GIVEN** `attempt <= 0` or normal positive `attempt` with valid `base_ms >= 0`, `max_ms >= 0`
- **WHEN** `compute_backoff_ms(attempt, base_ms, max_ms)` is called
- **THEN** returns `0` when `attempt <= 0`, and `min(max_ms, base_ms * 2^(attempt-1))` for positive `attempt`

#### Scenario [S2]: Huge attempt O(1) saturation and invalid negative config rejection
- **GIVEN** `attempt = 10_000` or `10**9`, or negative `base_ms` / `max_ms`
- **WHEN** `compute_backoff_ms(attempt, base_ms, max_ms)` is called
- **THEN** saturates to `max_ms` in O(1) time without OverflowError, and raises `ValueError` for negative `base_ms`/`max_ms`

### Invariant: Backoff calculation MUST NEVER run unbounded 2**attempt or pow(2, ...); MUST return 0 for attempt <= 0, saturate to max_ms in O(1) for huge attempts (e.g. 10**9), raise ValueError on negative base_ms/max_ms, and conserve all 5 baseline contract tests in tests/test_backoff_contract.py.
