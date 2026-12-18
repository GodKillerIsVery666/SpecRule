---
name: specrule-worktree
description: >-
  Create and verify an isolated git worktree workspace for a SpecRule change before
  editing code, preventing branch conflicts and protecting the main working tree. Use when
  working on parallel changes, risky refactors, or when requireWorktree is enabled.
---

# SpecRule Git Worktree Isolation

Isolate a SpecRule change in its own git worktree and branch so the primary working tree stays clean and multiple changes can progress safely in parallel.

## When to Use
- `specrule/config.yaml` has `workflow.requireWorktree: true`
- You are executing a medium/large feature or risky refactor
- Multiple changes or agents are working concurrently in the same repository

## Safe Setup Procedure

### 1. Choose a Clean Worktree Location
Check in order:
1. Existing project convention (e.g., `.worktrees/` or `worktrees/`)
2. Sibling directory outside the repo (`../<repo-name>-worktrees/<change-id>`) if in-repo directory is not ignored

**Safety check**: If placing the worktree inside the repository (e.g., `.worktrees/`), verify it is ignored by Git:
```bash
git check-ignore -q .worktrees
```
If not ignored, add `.worktrees/` to `.gitignore` before creating the worktree so worktree files are never accidentally staged.

### 2. Create the Worktree & Branch
```bash
git worktree add <worktree-path> -b specrule/<change-id>
```
Record `branch` and `worktree` in `specrule/changes/<change-id>/.specrule.yaml`.

### 3. Bootstrap & Verify Clean Baseline
Inside the new worktree:
1. Install dependencies if needed (`npm ci` / `pnpm install` / `uv sync` / `go mod download`, matching project stack).
2. Run the project's test suite to verify a **clean green baseline** before writing any new code.
3. If baseline tests already fail, STOP and report the pre-existing failures to the user before proceeding.

## Cleanup
Leave cleanup to **`specrule-archive`** after verification, review, and branch merge/PR are complete (`git worktree remove <worktree-path>`). Never force-remove a worktree with uncommitted work without explicit user confirmation.
