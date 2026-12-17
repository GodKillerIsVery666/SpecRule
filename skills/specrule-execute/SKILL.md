---
name: specrule-execute
description: >-
  Execute an approved SpecRule change by implementing tasks.md via Module-Batched TDD,
  updating task checkboxes at module boundaries, and handing off to specrule-verify.
  Use after a change proposal has been validated via specrule-propose.
---

# SpecRule Execute

Implement `specrule/changes/<change-id>/tasks.md` using **Module-Batched TDD** — full test rigor with minimal command round-trips.

> Follow the **Language Protocol** from `specrule-using`.

## Pre-Flight

1. If you have not already read `proposal.md`, delta `specs/*/spec.md`, and `tasks.md` in this session, read them in **1 parallel batch** (plus optional `design.md` if present).
2. If `workflow.requireWorktree: true`, invoke `specrule-worktree` first.

## Execution Loop (Module-Batched TDD — 1–3 Groups)

For each unchecked module group (`- [ ]`) in `tasks.md`:

1. **RED (Once per Group)**:
   - Write ALL failing tests covering every `#### Scenario:` and boundary/edge-case table for this module group together (no artificial test-count cap; assert real observable behavior).
   - Run the targeted test file **ONCE** (e.g. `npx vitest run tests/<module>.test.ts`) and verify the new tests fail for the expected missing-behavior reason (not an import/syntax typo).
2. **GREEN & REFACTOR (Once per Group)**:
   - Batch-implement the clean, minimal production code for the entire group.
   - Run the targeted test file **ONCE** to confirm GREEN, refactor if needed, and **NEVER delete or weaken tests after GREEN**.
   - **Do NOT run full `specrule verify` inside module groups** — reserve full `specrule verify <change-id>` for **ONE run** after all groups finish.
3. **Unexpected Failures**:
   - Switch immediately to `specrule-debug` (root-cause evidence before fixing; escalate after 3 failed attempts).
4. **Update `tasks.md` Once**:
   - Check off `- [x]` at module boundaries (or all at once when finishing a single-group change). Never hand-write command logs into `evidence.md`.

## Scale-Gated Subagents

- **Default (`<=4` prod files or cohesive modules)**: Execute directly in-session (zero subagent cold-start tax).
- **Large strictly disjoint multi-module work (`>4` prod files)**: Optionally dispatch isolated implementers using `references/implementer-prompt.md` and inspect actual diffs before checking off `tasks.md`.

## Completion Handoff

When all tasks in `tasks.md` are checked `- [x]`:
1. Run `specrule verify <change-id>` **once** (automatically verifies all gates, writes `evidence.md`, generates `.review-brief.md`, and prints the next review tier + inline 3-line Flow Banner).
2. Proceed into `specrule-review` (following `.review-brief.md`) and `specrule-archive`.
