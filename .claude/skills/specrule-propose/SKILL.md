---
name: specrule-propose
description: >-
  Turn an agreed direction into lean SpecRule change artifacts (quick 10-line micro spec.md,
  or full <=15-line proposal.md + delta specs with [S1]/[S2] positive/negative scenarios & Invariants;
  tasks.md and design.md optional).
---

# SpecRule Propose (`v0.10.7`)

- **`quick`**: `specrule new <id> --mode quick` → fill 10-line `spec.md` (unique `[S1]` happy + `[S2]` negative/boundary + `[S3]`… for extra rules + non-placeholder `### Invariant:`) → write `[S1]`/`[S2]`… tests + code → `specrule finish <id>`.
- **`full`**: `specrule new <id> --mode full --no-tasks -c <cap>` (auto-prints living `Invariant`s) → write concise `proposal.md` (`<=15` lines) + `specs/<cap>/spec.md` (`## ADDED/MODIFIED/REMOVED/RENAMED Requirements`, unique ascending `[S1]`, `[S2]`, `[S3]`… covering all distinct behaviors & failure boundaries, `### Invariant:`) in **1 parallel batch**. `tasks.md` and `design.md` are optional.
- **Seams & Vertical Slices**: Design clean **Seams** separating pure domain/validation logic from external I/O so each `[Sn]` scenario tests observable public behavior directly (no mock-heavy internal wiring). Only reference or update optional `specrule/GLOSSARY.md` when domain terms conflict.
- **Anti-Anchoring Rule**: `[S1]` + `[S2]` is ONLY a **minimum floor, NOT a cap** — multi-branch, stateful, or high-risk changes MUST enumerate every distinct requirement, edge case, and regression boundary rather than shrinking coverage to 2 tests.
- Skip standalone `validate` — `specrule finish <id>` (and `verify`) automatically validates specs!
