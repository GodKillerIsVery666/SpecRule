---
name: specrule-execute
description: >-
  Execute a SpecRule change via Module-Batched TDD ([S1]/[S2]-tagged failing tests ->
  `specrule verify --red --test <file>` on full -> implement preserving RED assertions ->
  `specrule finish <id>`).
---

# SpecRule Execute (`v0.6.0`)

1. **RED (`full` mode)**: Write `[S1]`/`[S2]`…-tagged (or `// @spec S1` across any language) failing tests covering all happy, negative, boundary, and regression cases (`[S1]`/`[S2]` is a minimum floor, not a cap), then run **`specrule verify <id> --red --test <test-file>`** once (lexically normalized assertion token conservation; `quick` mode skips `--red`).
2. **Parallel Subagent Decomposition (optional for multi-module work)**: Annotate independent tasks in `tasks.md` with `[files: ...]` or `--touch <globs>`, verify zero write-set overlap via `specrule worktree status <id>`, dispatch host-native subagents in isolated `specrule worktree create` branches for independent RED→GREEN execution, and merge cleanly via `specrule worktree merge <id> --clean`.
3. **GREEN & Refactor**: Implement clean production code without deleting, skipping, or weakening RED assertions (appending extra tests & benign formatting are welcome).
4. **1-Step Closure**: Run **`specrule finish <id>`** (auto-verifies, auto-reviews & archives on clean `light`/`standard`; stops with exact next command on `strict` or any gap).
5. **Unexpected Failures**: Switch to `specrule-debug` (root cause before patching).
