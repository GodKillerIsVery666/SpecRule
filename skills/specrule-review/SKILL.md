---
name: specrule-review
description: >-
  Run SpecRule's Two-Stage Code Review gate (Stage 1: Spec Compliance against proposal and
  delta specs; Stage 2: Code Quality, security, and maintainability) and handle review
  feedback objectively. Use after specrule-verify passes and before specrule-archive.
---

# SpecRule Two-Stage Review

Every completed change passes through **two distinct review stages in strict order**.
Never polish code style while spec requirements are still missing or wrong.

> Follow the **Language Protocol** from `specrule-using`.

## Stage 1 — Spec Compliance Review (First & Mandatory)

Compare `git diff` and `specrule diff <change-id>` against `proposal.md`, `design.md`, and every delta spec in `specrule/changes/<id>/specs/`:
1. **Completeness**: Is every `ADDED` / `MODIFIED` requirement and every `#### Scenario:` implemented AND tested?
2. **Removals**: Were `REMOVED` behaviors actually removed cleanly without dead code?
3. **Scope Discipline**: Are there unrequested "bonus" features, unrelated file edits, or silent deviations from `design.md`?
4. **Spec Sync**: If implementation legitimately differed from the original plan, were `design.md` and delta `specs/` updated to match reality?

**Gate**: Any Stage 1 finding is **BLOCKING**. Fix code (via TDD) or align specs (with user confirmation), re-run `specrule verify <change-id>`, and re-check Stage 1 before moving to Stage 2.

## Stage 2 — Code Quality & Risk Review

Review the full diff critically as a staff engineer:
- **Correctness & Edge Cases**: null/empty inputs, error paths, concurrency/race conditions, Windows/macOS/Linux path handling.
- **Security**: injection risks, path traversal, secret exposure, unsafe shell invocation, permission checks.
- **Architecture & Maintainability**: clean module boundaries, minimal duplication, readable naming, no dead code or commented-out blocks.
- **Test Quality**: tests assert observable behavior rather than brittle implementation trivia; failure paths are tested too.

Classify findings clearly:
- **Critical / Blocking**: Must fix before archive.
- **Important**: Should fix now unless explicitly deferred with user approval.
- **Minor / Nit**: Optional polish.

## Receiving Review Feedback (Anti-Sycophancy Protocol)

When responding to review feedback from a user or another reviewer/subagent:
- **Verify technically first** against the codebase and specs before agreeing.
- Never blindly say "You're right!" to an inaccurate suggestion — explain the concrete technical trade-off calmly.
- For valid findings: fix with TDD, re-run `specrule verify <change-id>`, and record the review outcome in `specrule/changes/<id>/evidence.md` under `Two-Stage Review Log`.

## Next Step
When Stage 1 and Stage 2 both pass with zero blocking issues, proceed to **`specrule-archive`**.
