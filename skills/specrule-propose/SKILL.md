---
name: specrule-propose
description: >-
  Turn an agreed direction into version-controlled SpecRule change artifacts under
  specrule/changes/<change-id>/ (proposal.md, delta specs, optional design.md,
  module-batched TDD tasks.md) and validate them with `specrule validate`. Use after
  specrule-explore or when the user asks to spec out or plan a concrete change.
---

# SpecRule Propose & Plan

Convert an agreed direction into a lean, validated change package under `specrule/changes/<change-id>/`.

> Follow the **Language Protocol** from `specrule-using`.

## Mode Split

- **`quick` mode**: Run `specrule new <id> --mode quick` and **skip this skill completely** — no `proposal.md` or `tasks.md` needed; implement directly with TDD and finish via `specrule verify <id> --close --notes "<summary>"`.
- **`full` mode**: Do NOT write production code before validating the spec package. In interactive sessions, pause for approval; in autonomous runs, proceed straight to execute once `specrule validate <id> --strict` passes.

## Step 1: Scaffold & Inspect Context

```bash
specrule new <change-id> --mode full --capability <capability> --title "<Title>"
```
If living specs exist and you haven't run it yet, run `specrule context` first so delta specs never contradict existing invariants.

## Step 2: Author All Artifacts in 1 Parallel Write Batch

Write all required files together in **one parallel turn** (concise, high-density, zero filler):
1. **`proposal.md`** (~30–50 lines): Why, In/Out of Scope, and a compact **`## Design`** section (module boundaries, interfaces, error/concurrency strategy). *Separate `design.md` is OPTIONAL — create it only for large multi-service architectures.*
2. **`specs/<capability>/spec.md`** (Delta Spec):
   - Use ONLY `## ADDED Requirements`, `## MODIFIED Requirements`, `## REMOVED Requirements`, `## RENAMED Requirements`.
   - Every `ADDED` / `MODIFIED` requirement MUST define `### Requirement: <Name>` and `>=1` observable `#### Scenario: <Name>` (`GIVEN / WHEN / THEN`).
3. **`tasks.md`** (**1–3 Cohesive Module TDD Groups**):
   - Group related scenarios into **1–3 module-level TDD groups** (`- [ ] 1.1 [Files: ...] ...`) — NOT 15 tiny one-assertion steps.
   - **NEVER add `verify`, `review`, or `archive` as checkboxes in `tasks.md`.**

## Step 3: Validate Once

```bash
specrule validate <change-id> --strict
```
Fix any errors (missing scenarios, broken `MODIFIED`/`REMOVED` targets, template placeholders), then transition into `specrule-execute`.
