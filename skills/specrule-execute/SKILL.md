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

## Optional Subagent / Parallel Dispatch

When your host environment supports subagents AND `tasks.md` contains truly independent tasks (disjoint files, no shared mutable state):
- Dispatch fresh, focused subagents per independent task, passing the exact relevant excerpt from `design.md`, `specs/`, and `tasks.md`.
- After each subagent returns, inspect its diff and run integration verification in the main workspace before checking off the task.
- Never dispatch concurrent subagents that edit the same files unless isolated in separate worktrees.

## Completion Handoff

When every item in `tasks.md` is checked `- [x]`:
1. Invoke **`specrule-verify`** (and run `specrule verify <change-id>`) to capture fresh verification evidence.
2. Invoke **`specrule-review`** for the Two-Stage Review (Spec Compliance + Code Quality).
3. Do NOT claim the change is done until both gates pass.
