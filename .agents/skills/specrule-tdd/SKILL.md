---
name: specrule-tdd
description: >-
  Enforce mechanically verified Module-Batched Test-Driven Development (RED receipt -> GREEN
  conservation -> REFACTOR) tied to explicit Spec Scenarios ([S1]/[S2]).
---

# SpecRule Mechanically Verified TDD

## THE IRON LAW

```text
NO PRODUCTION CODE WITHOUT FAILING TESTS FIRST — RECORD RED, PRESERVE EVERY RED TEST BLOCK TO GREEN.
```

## Module-Batched RED → GREEN → REFACTOR

Group work into **1–3 cohesive module groups**:

1. **RED (Batch per Group + CLI Receipt)**:
   - Write ALL failing tests covering every `#### Scenario [Sn]:` (happy + negative/boundary/error/security) and tag each test declaration with `[S1]`/`[S2]` (or `@spec S1` on the comment line immediately above).
   - Run **`specrule verify <change-id> --red --test "<targeted test command>"`** once (`<=60s`): CLI verifies real behavioral assertion failure (`strong`) or missing new module (`weak`), rejects syntax/TODO fakes, and snapshots every test block + production token hash in `.red-receipt.json`.
2. **GREEN (Batch Implementation + Conservation Check)**:
   - Implement clean production code WITHOUT deleting, skipping (`.skip`), or weakening any test block recorded at RED (you MAY append extra edge-case tests).
   - Run targeted tests to confirm GREEN, then run **`specrule verify <change-id>`** once after all groups complete — CLI mechanically checks RED→GREEN conservation, explicit `[Sn]` scenario traceability, Diff-to-Test negative coverage, and living-spec contract integrity.
3. **REFACTOR (Under Green Protection)**:
   - Tighten types and remove duplication while keeping every test green and intact.

## Four TDD Anti-Patterns (Behavior Over Implementation)

1. **Over-Mocking & Internal Coupling**: Assert public observable behavior across clean **Seams** — never lock tests to private helper call order or mock away the unit under test.
2. **Post-Hoc / Weakened RED**: Never implement production code before recording RED or loosen/skip RED assertions to chase green.
3. **Tautologies & Happy-Path Only**: Never assert constants (`expect(true).toBe(true)`) or skip negative/boundary/error scenarios.
4. **Oracle Mirroring**: Never copy production formulas verbatim into test assertions — verify against independent concrete expected values & invariants.
