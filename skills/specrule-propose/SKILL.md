---
name: specrule-propose
description: >-
  Turn an agreed direction into version-controlled SpecRule change artifacts under
  specrule/changes/<change-id>/ (proposal.md, delta specs with explicit [S1]/[S2] positive
  & negative scenarios and Invariants, optional design.md, and 1-3 TDD tasks.md groups)
  and validate with `specrule validate --strict`.
---

# SpecRule Propose & Plan (`v0.5.0`)

Convert an agreed direction into a lean, test-ready change package under `specrule/changes/<change-id>/`.

> Follow the **Language Protocol** from `specrule-using`.

## Mode Split

- **`quick` mode**: `specrule new <id> --mode quick` scaffolds `.specrule.yaml` + a concise **10-line micro `spec.md`** (`Goal`, `[S1]` happy, `[S2]` negative/boundary, `Invariant`). Fill those 10 lines directly — skip `proposal.md`/`design.md`/`tasks.md` and proceed straight to TDD (`[S1]`/`[S2]`-tagged tests) + `specrule verify <id> --close --notes "<verified boundaries>"`.
- **`full` mode**: Do NOT write production code before validating the spec package.

## Step 1: Scaffold & Inspect Living Invariants

```bash
specrule new <change-id> --mode full --capability <capability> --title "<Title>"
```
Inspect the auto-injected living-spec `Invariant`s (or run `specrule context`) so delta specs never contradict historical contracts.

## Step 2: Author All Artifacts in 1 Parallel Write Batch

1. **`proposal.md`** (~30–50 lines): Why, In/Out Scope, and compact `## Design` (`design.md` is optional).
2. **`specs/<capability>/spec.md`** (Delta Spec):
   - Use ONLY `## ADDED Requirements`, `## MODIFIED Requirements`, `## REMOVED Requirements`, `## RENAMED Requirements`.
   - Give EVERY scenario an explicit stable ID (`#### Scenario [S1]: ...`, `#### Scenario [S2]: ...`) — never rely on implicit numbering.
   - Include **BOTH** happy-path (`[S1]`) AND **negative / error / boundary / concurrency** (`[S2]+`) scenarios for every capability, plus explicit `### Invariant:` lines for rules future sessions must never break.
3. **`tasks.md`** (**1–3 Cohesive Module TDD Groups**):
   - Group related scenarios into 1–3 module TDD groups (`- [ ] 1.1 [Files: ...] ...`). NEVER put `verify`/`review`/`archive` as checkboxes.

## Step 3: Validate Once

```bash
specrule validate <change-id> --strict
```
Fix all errors (and any `MISSING_NEGATIVE_SCENARIO` warnings), then enter `specrule-execute`.
