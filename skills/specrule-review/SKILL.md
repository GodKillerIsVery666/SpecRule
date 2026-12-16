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

## Risk- & Scale-Tiered Two-Stage Review

Both Stage 1 (Spec Compliance) and Stage 2 (Code Quality) are **always mandatory in strict order**, followed by `specrule review <change-id> --stage1 pass --stage2 pass`. Choose the review execution mode by **scale and risk**:

- **Tier A — Independent Fresh-Context Subagent Blind Review (Mandatory)** when ANY condition applies (and the host supports subagents):
  - The change touches **> 3 production files** or **> 250 changed lines**, OR
  - It touches **high-risk domains** (authentication/security, pricing/billing/payments, data persistence/migrations, concurrency/state machines, or public API contracts), OR
  - The user explicitly requests strict independent review.
  - Dispatch a **fresh-context subagent** using **`references/spec-reviewer-prompt.md`** for Stage 1 (pass ONLY change artifacts, `specrule diff <change-id>`, and `git diff` — never bias it with implementer excuses).
  - Only after Stage 1 returns `PASS`, dispatch a **fresh-context subagent** using **`references/quality-reviewer-prompt.md`** for Stage 2.
- **Tier B — Fast Single-Pass Structured Review** ONLY for localized, low-risk changes (**≤ 3 production files**, **≤ 250 changed lines**, non-high-risk domain) or hosts without subagents:
  - Run Stage 1 and Stage 2 explicitly in two distinct passes following the exact checklists in `references/spec-reviewer-prompt.md` and `references/quality-reviewer-prompt.md` without paying serial subagent cold-start overhead.

If ANY blocking issue is found in either tier: fix it via TDD, re-run `specrule verify <change-id>`, and re-verify the failing stage until clean.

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

## Record Review Verdict & Next Step
When Stage 1 and Stage 2 both pass with zero blocking issues:
1. Record the verified review outcome bound to the current workspace fingerprint:
   ```bash
   specrule review <change-id> --stage1 pass --stage2 pass
   ```
2. If `workflow.autoPromptFlow` is `true`, run `specrule status <change-id> --banner` and append its 3-line **Chat-UI Flow Banner** inviting the user to preview `specrule diff <change-id>` and proceed to **`specrule-archive`** (`/sr:archive <change-id>`).
