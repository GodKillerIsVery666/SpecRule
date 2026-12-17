---
name: specrule-explore
description: >-
  Explore the codebase and brainstorm requirements before proposing or writing code.
  Combines Socratic requirement clarification, living-spec inspection, and architectural
  trade-off comparison. Use whenever starting a new feature, tackling ambiguous intent,
  or evaluating design options before calling specrule-propose.
---

# SpecRule Explore & Brainstorm

Turn ambiguous intent into a crystal-clear direction **before** editing production code.

> Follow the **Language Protocol** from `specrule-using`.

## HARD GATE

**DO NOT modify production source files during Explore.** *(Read-only runtime probes like `node -e "..."` and `specrule context` are allowed.)*

## Fast, Grounded Process

1. **Ground in 1 Parallel Batch**:
   - Run `specrule context [paths...]` first to surface existing living-spec invariants, recent decisions, and active change overlaps (`<=80` lines).
   - Parallel-read directly affected source/test files (do not read unrelated modules).
2. **Fast-Track vs Clarify**:
   - **Clear requirements**: State the selected mode (`full` / `quick`) and chosen approach concisely and move straight into `specrule-propose` (run 1 read-only `node -e` probe first if bugfix/numeric/date/encoding/concurrency).
   - **Ambiguous requirements**: Ask focused, high-leverage questions (or query any available PM/product oracle) covering data units, error/atomicity policy, boundary semantics, and output schema before locking specs.
3. **Compare 2–3 Approaches (When Non-Trivial)**:
   - Briefly compare trade-offs (blast radius, testability, YAGNI) and recommend one option.
4. **Hand Off**:
   - Never write `docs/plans/`. Proceed into `specrule new <id> --mode full` (or `quick`) so the agreed contract is captured under `specrule/changes/<id>/`.
