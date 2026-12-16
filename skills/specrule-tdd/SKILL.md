---
name: specrule-tdd
description: >-
  Enforce strict Test-Driven Development (RED -> GREEN -> REFACTOR) when implementing any
  feature, requirement scenario, or bug fix. Use during specrule-execute or whenever writing
  or changing executable behavior.
---

# SpecRule Test-Driven Development (TDD)

## THE IRON LAW

```text
NO PRODUCTION CODE WITHOUT A FAILING TEST FIRST.
```

If you wrote production code before writing and running a failing test, delete or stash the untested implementation and restart from the test — unless the user explicitly waives TDD for a non-executable artifact (pure docs, styling assets, or generated config).

## The RED → GREEN → REFACTOR Cycle

### 1. RED — Write One Minimal Failing Test
- Pick one concrete scenario from `specrule/changes/<id>/specs/` or `tasks.md`.
- Write a single, clear test asserting the observable behavior (prefer real collaborators over heavy mocking).
- Run the test command and **verify that it fails for the right reason** (missing behavior or wrong result — NOT a typo or syntax error).

### 2. GREEN — Write the Minimal Code to Pass
- Implement the simplest production code that makes the failing test pass.
- Resist speculative features, unused abstractions, or unrelated refactors.
- Re-run the test and verify it passes cleanly alongside existing tests.

### 3. REFACTOR — Improve Design Under Green Protection
- Remove duplication, clarify naming, tighten types, and simplify control flow.
- Keep behavior unchanged; re-run tests after every refactor step to confirm zero regressions.

## Common Rationalizations (All Invalid)

| Excuse | Reality |
| :--- | :--- |
| "It's too small to test first" | Small changes break production most often and take 30 seconds to test first. |
| "I'll write the tests right after I finish coding" | Post-hoc tests verify what you wrote, not what the spec required, and never prove the test can catch a failure. |
| "I already tested it manually" | Manual checks cannot be re-run automatically during `specrule verify` or CI. |
| "Deleting code I already wrote feels wasteful" | Keeping unverified code creates hidden debt and defeats TDD. |
| "Mocking everything is faster than wiring real code" | Heavy mocks test your mock setup instead of real behavior and hide integration bugs. |
| "The test passed immediately on the first run, so we're good" | A test that never failed proves nothing — verify it fails when the target behavior is broken. |

## Red Flags (STOP & Restart From RED)
- Production code exists before a failing test was executed.
- The test fails only with a syntax/import error rather than asserting the missing behavior.
- You are editing an existing test assertion just to make a broken implementation pass.

## Verification Check
Before marking a TDD task done:
- Every new or changed behavior maps to at least one test that was observed failing before the fix/implementation and passing after.
- Test output has zero skipped/broken assertions introduced by this change.
