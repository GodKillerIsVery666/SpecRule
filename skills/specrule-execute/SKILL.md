---
name: specrule-execute
description: >-
  Execute an approved SpecRule change by implementing tasks.md sequentially or via parallel
  subagents with strict TDD, continuous task checkbox tracking, and evidence logging. Use
  after a change proposal has been approved via specrule-propose.
---

# SpecRule Execute

Implement an approved change in `specrule/changes/<change-id>/tasks.md` with strict engineering discipline.

> Follow the **Language Protocol** from `specrule-using`.

## Pre-Flight Checklist

1. Locate the active change (`specrule status` or inspect `specrule/changes/<change-id>/`).
2. Read ALL active artifacts before touching code:
   - `proposal.md` (stay strictly within In Scope; reject scope creep)
   - `design.md` (follow agreed module boundaries)
   - `specs/*/spec.md` (every scenario is a contract to test)
   - `tasks.md` (exact execution sequence)
   - `evidence.md` (prior progress if resuming a compacted or multi-session change)
3. Check `specrule/config.yaml`:
   - If `workflow.requireWorktree: true` (or the user requested isolation), invoke **`specrule-worktree`** first.
4. Run baseline verification tests before making edits (keep baseline output in chat/working notes — do NOT hand-write manual command logs into `evidence.md`, which is owned by `specrule verify`).

## Execution Loop (Slice-Batched TDD)

Define one **slice** as a single top-level task group in `tasks.md` (covering `<=1` test file per slice). For each unchecked slice (`- [ ]`):

1. **Apply Slice-Batched Strict TDD (`specrule-tdd`)**:
   - Write the failing tests for the current slice together (**RED**), run the targeted test file **once** (e.g. `npx vitest run tests/<slice>.test.ts`), and confirm **each new test name fails for the expected behavioral reason** (not a syntax/import typo masking assertions).
   - Implement the minimal production code to make the slice pass (**GREEN**), then refactor cleanly (**REFACTOR**).
   - **Do NOT run full `specrule verify` after every individual task slice** — run targeted unit tests inside slices, and reserve full `specrule verify <change-id>` (all tests + lint/typecheck + build + workspace fingerprint) for **one final run** after all slices complete!
2. **If Something Fails Unexpectedly**:
   - Immediately switch to **`specrule-debug`** (root-cause investigation). NEVER guess or patch blindly.
3. **Update State at Slice Boundaries**:
   - Check off `- [x]` in `tasks.md` at the end of each passing slice (batch checkbox updates instead of micro-editing after every single assertion); let `specrule verify` own verification logs in `evidence.md`.
4. **Keep Changes Scoped**:
   - If you discover a requirement mismatch or unexpected architectural flaw mid-execution, **STOP**, report the conflict to the user, and update `proposal.md` / `design.md` / delta `specs/` before writing divergent code. Never let specs silently drift from code.

## Scale-Gated Subagent Execution

Match execution overhead to task scale (avoid spawning cold-start subagents for tiny single-file tasks):
- **Direct In-Session Execution (Default for Small / Cohesive Changes)**: When implementing `<=3` production files or tightly coupled tasks in one module, execute the TDD loop sequentially in the current session to stay fast and focused.
- **Fresh-Context Subagent Execution (Multi-Module / Parallel Slices)**: For larger multi-module changes (`>3` production files, long task lists, or strictly disjoint parallel slices) when your host supports subagents:
  - Load **`references/implementer-prompt.md`** (in this skill's directory) as the structured prompt template for each independent task slice.
  - Pass the exact relevant excerpt from `proposal.md`, `design.md`, delta `specs/`, and `tasks.md` — never force a subagent to guess requirements from vague chat memory.
  - Execute dependent tasks **sequentially** on a clean state; run parallel subagents ONLY on strictly disjoint files (or isolated worktrees).
  - After each subagent reports `STATUS`, inspect the actual `git diff` and verify before checking off `- [x]` in `tasks.md`. Never take a subagent's `DONE` claim on faith.
  - If a subagent reports `STATUS: BLOCKED` (spec conflict or 3-strike debug failure), stop and resolve with the user before continuing.

## Completion Handoff

When every item in `tasks.md` is checked `- [x]`:
1. Invoke **`specrule-verify`** (and run `specrule verify <change-id>`) to capture fresh fingerprint-verified evidence in `evidence.md`.
2. Run `specrule review <change-id> --plan` and invoke **`specrule-review`** according to the CLI-computed tier.
3. If `workflow.autoPromptFlow` is `true`, run `specrule status <change-id> --banner` and append its 3-line **Chat-UI Flow Banner** guiding the user into `Verify` / `Review`.
4. Do NOT claim the change is done until **zero `CRITICAL / BLOCKING` review findings remain AND `specrule verify <change-id>` holds a fresh passing fingerprint**.
