---
name: specrule-propose
description: >-
  Turn an agreed direction into lean SpecRule change artifacts (quick 10-line micro spec.md,
  or full <=15-line proposal.md + delta specs with [S1]/[S2] positive/negative scenarios & Invariants;
  tasks.md and design.md optional).
---

# SpecRule Propose (`v0.5.1`)

- **`quick`**: `specrule new <id> --mode quick` → fill 10-line `spec.md` (`[S1]` happy + `[S2]` negative/boundary + non-placeholder `### Invariant:`) → write `[S1]`/`[S2]` tests + code → `specrule finish <id>`.
- **`full`**: `specrule new <id> --mode full --no-tasks -c <cap>` (auto-prints living `Invariant`s) → write concise `proposal.md` (`<=15` lines) + `specs/<cap>/spec.md` (`## ADDED/MODIFIED/REMOVED/RENAMED Requirements`, explicit `[S1]` happy + `[S2]` negative/boundary scenarios, `### Invariant:`) in **1 parallel batch**. `tasks.md` and `design.md` are optional.
- Skip standalone `validate` — `specrule finish <id>` (and `verify`) automatically validates specs!
