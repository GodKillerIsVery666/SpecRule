---
name: specrule-execute
description: >-
  Execute a SpecRule change via Module-Batched TDD ([S1]/[S2]-tagged failing tests ->
  `specrule verify --red --test "<targeted test command>"` on full -> implement preserving RED assertions ->
  `specrule finish <id>`).
---

# SpecRule Execute

1. **RED (`full` mode)**: Write `[S1]`/`[S2]`…-tagged (or `// @spec S1` across any language) failing tests covering all happy, negative, boundary, and regression cases (`[S1]`/`[S2]` is a minimum floor, not a cap), then run **`specrule verify <id> --red --test "<targeted test command>"`** once (e.g. `npx vitest run <file>`, `pytest <file>`, `cargo test -p <pkg> --test <name>`; lexically normalized assertion token conservation; `quick` mode skips `--red`).
2. **Parallel Subagent Decomposition (only for `>=2` disjoint slices / `>=3` files; skip on 1–2 files)**: Follow **`references/subagent-playbook.md`** with **`references/implementer-prompt.md`** — annotate tasks with `[files: ...]` / `--touch <globs>`, verify 0 conflicts via `specrule worktree status <id>`, execute slices in isolated `specrule worktree create <id> --slice <name>` branches, and merge via `specrule worktree merge <id> --slice <name> --clean`.
3. **GREEN & Refactor**: Implement clean production code without deleting, skipping, or weakening RED assertions (appending extra tests & benign formatting are welcome).
4. **1-Step Closure**: Run **`specrule finish <id>`** (auto-verifies, auto-reviews & archives on clean `light`/`standard`; stops with exact next command on `strict` or any gap).
5. **Unexpected Failures**: Switch to `specrule-debug` (root cause before patching).
