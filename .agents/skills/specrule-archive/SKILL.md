---
name: specrule-archive
description: >-
  Complete a verified SpecRule change by merging Delta Specs into living specs under
  specrule/specs/, updating spec-index.json, cleaning temporary probes, archiving the
  change, and auto-validating all living specs. Use after verify and review pass.
---

# SpecRule Archive & Branch Finish

Close the loop in **one deterministic command** — no redundant `diff` + `validate --all` + `status --banner` turns required!

> Follow the **Language Protocol** from `specrule-using`.

## Execute Archive

- **`full` mode** (merges delta specs, updates `specrule/spec-index.json`, removes ephemeral `.probes/`, moves change to `specrule/changes/archive/YYYY-MM-DD-<id>/`, auto-runs `validate --all`, and emits the final 3-line Flow Banner inline):
  ```bash
  specrule archive <change-id>
  ```
  *(Optional: use `specrule diff <change-id>` or `--dry-run` only when a human wants a pre-merge preview; use `specrule sync <change-id>` for mid-flight long-running spec promotion.)*
- **`quick` mode**: Already archived automatically by `specrule verify <change-id> --close --notes "<summary>"` (or manually via `specrule archive <change-id> --skip-specs`).

## Branch / Worktree Finish (Interactive Sessions)

If working on a feature branch or git worktree in an interactive session, mirror the emitted 3-line completion Flow Banner and let the user choose before any destructive/remote git action:
1. Keep local branch/worktree ready
2. Merge locally & re-run tests
3. Push / open PR (only if requested)
4. Discard branch/worktree (requires explicit confirmation)
