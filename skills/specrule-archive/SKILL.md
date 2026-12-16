---
name: specrule-archive
description: >-
  Complete a verified SpecRule change by previewing its spec diff, merging Delta Specs
  into living specs under specrule/specs/, moving the change to specrule/changes/archive/,
  and cleanly finishing the development branch or git worktree. Use only after
  specrule-verify and specrule-review have passed.
---

# SpecRule Archive & Branch Finish

Close the loop: promote approved Delta Specs into durable **Living Specs**, archive the change history, and finish the git branch cleanly.

> Follow the **Language Protocol** from `specrule-using`.

## Pre-Archive Safety Gate

Verify ALL four conditions before archiving:
1. `specrule validate <change-id> --strict` passes with **0 errors**.
2. Every task in `tasks.md` is checked `- [x]`.
3. `evidence.md` contains fresh passing test/build verification output AND passed Two-Stage Review results.
4. Working tree changes are clean and intentional (`git status`, `git diff --stat`).

## Step 1: Preview Living Spec Diff & Dry Run

Run:
```bash
specrule diff <change-id>
specrule archive <change-id> --dry-run
```
Review the line-level diff and `ADDED` / `MODIFIED` / `REMOVED` / `RENAMED` counts per capability to confirm the living spec updates match intent.

## Step 2: Merge Delta Specs & Archive Change (or Mid-Flight Sync)

- For **long-running changes** where you want to promote stable Delta Specs into `specrule/specs/` while keeping the change active:
  ```bash
  specrule sync <change-id>
  ```
- For **completed changes**, merge Delta Specs and archive:
  ```bash
  specrule archive <change-id>
  ```
  (For `quick` changes with no behavioral delta specs, use `specrule archive <change-id> --skip-specs`.)
  Note: `specrule archive` enforces fresh passing verification evidence in `evidence.md` whenever `workflow.requireVerificationEvidence` is enabled.

Confirm:
- `specrule/specs/<capability>/spec.md` is updated cleanly with the merged requirements.
- `specrule/changes/<change-id>/` has been moved to `specrule/changes/archive/YYYY-MM-DD-<change-id>/`.
- Run `specrule validate --all` to confirm the entire living spec library remains valid.

## Step 3: Finish Development Branch (Explicit User Choice + Chat-UI Flow Banner)

If working on a feature branch or git worktree, present clear options to the user (in their configured language) — alongside the final 3-line **Chat-UI Flow Banner** (`Explore ✔ → Propose ✔ → Execute ✔ → Verify ✔ → Review ✔ → Archive ✔`) when `workflow.autoPromptFlow` is `true` — and **wait for their choice** before executing destructive or remote actions:
1. **Commit & keep branch ready** (leave local branch/worktree intact for further work)
2. **Merge into base branch locally** (fast-forward or merge commit, then re-run tests)
3. **Prepare Pull Request** (push branch and create PR only if explicitly requested by the user)
4. **Discard branch / worktree** (requires explicit confirmation from the user)

If a git worktree was created for this change and the user chooses to clean it up after merging:
```bash
git worktree remove <worktree-path>
```
Never delete a branch or worktree containing unmerged commits without explicit user approval.
