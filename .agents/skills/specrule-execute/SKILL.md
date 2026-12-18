---
name: specrule-execute
description: >-
  Execute a SpecRule change via Module-Batched TDD ([S1]/[S2]-tagged failing tests ->
  `specrule verify --red --test <file>` on full -> implement preserving RED assertions ->
  `specrule finish <id>`).
---

# SpecRule Execute (`v0.5.1`)

1. **RED (`full` mode)**: Write `[S1]`/`[S2]`-tagged failing tests covering happy + negative/boundary cases, then run **`specrule verify <id> --red --test <test-file>`** once (normalized assertion token conservation; `quick` mode skips `--red`).
2. **GREEN & Refactor**: Implement clean production code without deleting, skipping, or weakening RED assertions (appending extra tests & benign formatting are welcome).
3. **1-Step Closure**: Run **`specrule finish <id>`** (auto-verifies, auto-reviews & archives on clean `light`/`standard`; stops with exact next command on `strict` or any gap).
4. **Unexpected Failures**: Switch to `specrule-debug` (root cause before patching).
