---
name: specrule-tdd
description: >-
  Enforce Module-Batched Test-Driven Development (RED -> GREEN -> REFACTOR) when implementing
  any feature, requirement scenario, or bug fix. Use during specrule-execute or whenever
  writing or changing executable behavior.
---

# SpecRule Module-Batched TDD

## THE IRON LAW

```text
NO PRODUCTION CODE WITHOUT FAILING TESTS FIRST — NEVER DELETE TESTS AFTER GREEN.
```

## Module-Batched RED → GREEN → REFACTOR

Group related scenarios into **1–3 cohesive module groups** (avoid burning 10+ separate test runs on single assertions while preserving 100% test-first discipline):

1. **RED (Batch per Module Group)**:
   - Write ALL failing tests covering every `#### Scenario:` plus boundary, error, concurrency, and security edge cases for the module group (zero artificial test-count cap; test real collaborators over brittle mocks).
   - Run the targeted test file **ONCE** and confirm new tests fail for the expected behavioral reason (not a syntax/import error).
2. **GREEN (Batch Implementation)**:
   - Write clean, minimal production code satisfying every test in the group.
   - Run the targeted test file **ONCE** and confirm 100% pass with zero skipped assertions.
3. **REFACTOR (Under Green Protection)**:
   - Tighten types, remove duplication, and re-run targeted tests if logic changed.
   - **Never delete or weaken a test to make broken code pass.**

## Invalid Rationalizations

- "I'll write tests after coding" → **NO.** Post-hoc tests rationalize bugs instead of proving test sensitivity.
- "One-line fixes don't need tests" → **NO.** Regression tests for small fixes prevent repeat incidents.
- "The test passed on the first run before coding" → **NO.** A test that never failed proves nothing.
