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
4. Run baseline verification tests before making edits and record the baseline result in `evidence.md`.

## Execution Loop

For each unchecked task (`- [ ]`) in `tasks.md`:

1. **Apply Strict TDD (`specrule-tdd`)**:
   - Write or update the failing test covering the task's spec scenario first (**RED**).
   - Run the test and confirm it fails for the expected reason.
   - Write the minimal production code to pass (**GREEN**).
   - Refactor cleanly while keeping tests green (**REFACTOR**).
2. **If Something Fails Unexpectedly**:
   - Immediately switch to **`specrule-debug`** (root-cause investigation). NEVER guess or patch blindly.
3. **Update State Immediately**:
   - Check off `- [x]` in `tasks.md` **only after** the task's verification command actually passes.
   - Log concise command outcomes in `evidence.md` so progress survives session restarts or context compaction.
4. **Keep Changes Scoped**:
   - If you discover a requirement mismatch or unexpected architectural flaw mid-execution, **STOP**, report the conflict to the user, and update `proposal.md` / `design.md` / delta `specs/` before writing divergent code. Never let specs silently drift from code.

## Subagent-Driven Execution (Preferred When Host Supports Subagents)

To prevent long-session context pollution and spec drift, prefer **fresh-context subagent execution** whenever your host supports subagents:
- Load **`references/implementer-prompt.md`** (in this skill's directory) as the structured prompt template for each independent task or disjoint task slice.
- Pass the exact relevant excerpt from `proposal.md`, `design.md`, delta `specs/`, and `tasks.md` — never force a subagent to guess requirements from vague chat memory.
- Execute dependent tasks **sequentially** on a clean state; run parallel subagents ONLY on strictly disjoint files (or isolated worktrees).
- After each subagent reports `STATUS`, inspect the actual `git diff` and run verification yourself before checking off `- [x]` in `tasks.md`. Never take a subagent's `DONE` claim on faith.
- If a subagent reports `STATUS: BLOCKED` (spec conflict or 3-strike debug failure), stop and resolve with the user before continuing.

## Completion Handoff

When every item in `tasks.md` is checked `- [x]`:
1. Invoke **`specrule-verify`** (and run `specrule verify <change-id>`) to capture fresh fingerprint-verified evidence in `evidence.md`.
2. Invoke **`specrule-review`** for independent Two-Stage Review (Stage 1 Spec Compliance → Stage 2 Code Quality).
3. If `workflow.autoPromptFlow` is `true`, run `specrule status <change-id> --banner` and append the 3-line **Chat-UI Flow Banner** guiding the user into `Verify` / `Review`.
4. Do NOT claim the change is done until both gates pass.
