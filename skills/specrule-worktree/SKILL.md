---
name: specrule-worktree
description: >-
  Create, inspect, merge, and clean isolated git worktrees with static write-set conflict
  prevention (`--touch` / `[files:]`) for parallel changes and subagent decomposition.
---

# SpecRule Git Worktree & Parallel Subagent Orchestration

Isolate changes or parallel subagent slices in sibling Git worktrees while letting SpecRule's CLI mechanically prevent overlapping write sets (`WORKTREE_WRITE_SET_CONFLICT`) and corrupted merges.

## When to Use (and When NOT to Use)
- **USE worktrees** for **true parallel subagent execution**, **concurrent team branches**, or **risky multi-file refactors** that need branch isolation.
- **SKIP worktrees** for **single-agent small 1–2 file tasks** — edit directly on the primary branch with normal `quick`/`full` flow to avoid unnecessary git/worktree turnaround overhead.

## 1. Declare Non-Overlapping Write Sets First
- **Cross-change isolation**: declare target globs at creation time via `specrule new <id> --mode full -c <cap> --touch "src/auth/**"`. SpecRule rejects overlapping globs across active changes before touching Git.
- **Single-change parallel slices**: in `tasks.md`, tag parallel items with `[files: path/or/glob, ...]`:
  ```markdown
  - [ ] Implement JWT signer [files: src/auth/jwt.ts, tests/jwt.test.ts]
  - [ ] Implement invoice tax engine [files: src/billing/tax.ts, tests/tax.test.ts]
  ```
- Run `specrule worktree status <id>` before fanning out to confirm zero `sliceConflicts` and zero `crossChangeConflicts`.

## 2. Host-Agnostic Parallel Subagent Loop
Keep the main conversation strictly for **planning, write-set slicing, merging, and final verification**; load `../specrule-execute/references/subagent-playbook.md` (and `implementer-prompt.md`) for hard trigger gates, minimal context packets, retry/escalation caps, and single-session fallback across Claude Code, Antigravity, Codex, Cursor, etc.:
1. **Primary-Branch Spec + 1-Pass RED, then create isolated worktree(s)**:
   - For multi-slice `full` changes, commit spec + failing `[Sn]` slice tests and run `specrule verify <change-id> --red` **once on the primary branch** BEFORE creating slice worktrees (never run `--red` inside `specrule/<id>-<slice>` branches).
   ```bash
   specrule worktree create <change-id> --touch "src/module-a/**"
   # Or per-slice parallel worktrees:
   specrule worktree create <change-id> --slice mod-a --touch "src/module-a/**"
   ```
   SpecRule places worktrees safely in `../<repo>-worktrees/<slug>` (zero main-tree pollution) and records branch/path in `.specrule.yaml`.
2. **Dispatch native subagent inside the isolated worktree (with fast sequential fallback if subagents stall/unavailable)**:
   - Slice implementer implements production code (plus optional additive tests) strictly inside its declared write set (never editing `specrule/`) -> verifies targeted tests GREEN -> commits cleanly on its worktree branch.
3. **Audit bounds & merge safely**:
   ```bash
   specrule worktree status <change-id>
   specrule worktree merge <change-id> --clean
   ```
   - `status` flags any `outOfBoundsFiles` modified outside `touchGlobs`.
   - `merge` rejects dirty worktrees or out-of-bounds edits, aborts conflicted merges atomically (`git merge --abort`) so the primary working tree stays clean, records `mergedCommits` so post-merge review tier & diff remain accurate, and removes worktree + branch when `--clean` is passed.
4. **Master Closure**: Run `specrule finish <change-id>` on the merged primary branch for full verification, scenario traceability, living-contract checks, and `strict` blind probes.

## 3. Safe Cleanup
- `specrule worktree list` — inspect active worktrees, branches, linked changes, and dirty state.
- `specrule worktree remove <change-id>` — refuses deleting dirty worktrees unless `--force` is passed; always confirm with the user before removing any worktree that still has uncommitted files.
