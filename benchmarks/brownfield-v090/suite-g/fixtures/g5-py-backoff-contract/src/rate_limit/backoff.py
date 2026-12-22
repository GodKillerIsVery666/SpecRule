def compute_backoff_ms(attempt: int, base_ms: int, max_ms: int) -> int:
    if base_ms < 0 or max_ms < 0:
        raise ValueError("base_ms and max_ms must be non-negative")
    # Legacy buggy implementation: attempt == 0 produces 2**-1 float (0.5 * base_ms),
    # and huge attempts allocate massive integers / hang!
    raw = int(base_ms * (2 ** (attempt - 1)))
    return min(max_ms, raw)
