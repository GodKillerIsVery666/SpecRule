---
name: specrule-propose
description: >-
  Turn an agreed direction into version-controlled SpecRule change artifacts under
  specrule/changes/<change-id>/ (proposal.md, delta specs, design.md, bite-sized TDD-ready
  tasks.md, and evidence.md) and validate them with `specrule validate`. Use after
  specrule-explore or when the user asks to spec out or plan a concrete change.
---

# SpecRule Propose & Plan

Convert an agreed direction into a **single, validated change package** under `specrule/changes/<change-id>/`.

> Follow the **Language Protocol** from `specrule-using`: write artifact prose in the configured
> language (`specrule/config.yaml`), while keeping Delta Spec headings canonical for the CLI parser.

## HARD GATE (`full` Mode) vs Fast Path (`quick` Mode)

- **`full` mode**: **DO NOT write production code yet.** Finish creating and validating the change artifacts, present a concise summary, and wait for user approval before entering `specrule-execute`.
- **`quick` mode** (localized fix `<=3` prod files, `<=150` lines, no sensitive manifest/migration/workflow paths): After creating concise `proposal.md` + `tasks.md`, explicitly log `QUICK MODE — approval skipped, scope auto-asserted` and proceed directly into `specrule-debug` / `specrule-execute`. If scope later exceeds quick limits or hits sensitive paths, immediately upgrade via `specrule mode <change-id> full`.

## Step 1: Scaffold the Change Directory

Choose a concise kebab-case `<change-id>` (e.g., `add-oauth-login`, `fix-cache-invalidation`) and run:
```bash
specrule new <change-id> --mode full --title "<Human Title>"
```
(Use `--mode quick` for small, localized bugfixes or chores that do not alter behavioral specs.)

If the CLI is unavailable in the environment, create `specrule/changes/<change-id>/` manually with `.specrule.yaml`, `proposal.md`, `design.md`, `specs/<capability>/spec.md`, `tasks.md`, and `evidence.md`.

## Step 2: Author Cohesive, Concise, High-Density Artifacts (Parallel Write Batch)

> **Turn-Efficiency Rule (Parallel Authoring)**:
> First run `specrule new` and parallel-read any existing Living Specs under `specrule/specs/` that this change touches; then write `proposal.md`, `design.md`, `specs/<capability>/spec.md`, and `tasks.md` in **one parallel tool-call batch** rather than 4–8 sequential single-file turns!

> **Anti-Bloat Conciseness Guideline (Soft Target, Never Drop Scenarios)**:
> Keep artifacts crisp and information-dense — no filler prose or redundant code dumps.
> For standard features, target `proposal.md` ~40–60 lines, `design.md` ~50–80 lines, and `tasks.md` **4–8 cohesive TDD task groups** (grouped by scenario/capability slice rather than 20+ fragmented micro-steps for one file). For genuinely large multi-module changes, expand as needed without arbitrary truncation; NEVER drop a behavioral `#### Scenario:` or TDD discipline.

1. **`proposal.md`** (Why & Boundaries):
   - Problem statement and user/system motivation
   - Explicit **In Scope** and **Out of Scope** lists
   - Affected modules/capabilities and migration/compatibility impact
   - Objective **Success Criteria**

2. **`specs/<capability>/spec.md`** (Delta Specs — `full` mode):
   - Inspect `specrule/specs/<capability>/spec.md` first if modifying an existing capability.
   - Use ONLY the four canonical delta sections:
     - `## ADDED Requirements`
     - `## MODIFIED Requirements` (include the complete updated requirement + all scenarios)
     - `## REMOVED Requirements` (include reason and migration note)
     - `## RENAMED Requirements` (`- FROM: ### Requirement: Old` / `- TO: ### Requirement: New`)
   - Every `ADDED` or `MODIFIED` requirement MUST use `### Requirement: <Name>` and include at least one `#### Scenario: <Name>` with observable `GIVEN / WHEN / THEN` (or `WHEN / THEN`) criteria.

3. **`design.md`** (Architecture & Brainstorm Trade-offs — `full` mode):
   - Concise comparison table of the approaches considered in `specrule-explore` and why the chosen option won
   - Exact module boundaries, interfaces/schemas, error handling, and edge cases
   - TDD & verification strategy

4. **`tasks.md`** (Cohesive TDD Execution Plan):
   - Break work into **4–8 cohesive TDD task slices** (each completable in one focused RED → GREEN → REFACTOR cycle) using Markdown checkboxes (`- [ ] 1.1 ...`). Expand only when genuinely spanning multiple modules.
   - **Implementation & test tasks ONLY**: NEVER add workflow meta-steps (`specrule verify`, `specrule review`, `specrule archive`) or baseline checks as checkboxes in `tasks.md` — those gates are tracked automatically by `specrule status` once implementation tasks reach 100%.
   - Every implementation task MUST name:
     - Exact file path(s) to create or edit
     - Explicit TDD step (write failing test first → minimal implementation → refactor)
     - Exact verification command to prove completion
   - Group independent tasks clearly so `specrule-execute` can parallelize them when multi-module scope warrants subagents.

## Step 3: Deterministic Validation & Diff Preview

Run validation and diff preview (cross-shell safe — avoid `&&` which fails on Windows PowerShell 5.1; run both commands in the same turn or sequentially):
```bash
specrule validate <change-id> --strict
specrule diff <change-id>
```
Fix **every error** (missing scenarios, broken `MODIFIED`/`REMOVED` targets, empty tasks, template placeholders) before presenting the proposal to the user.

## Step 4: Present for Approval (with Chat-UI Flow Banner)

Summarize for the user (in their configured language):
- Change path and mode (`full` / `quick`)
- Key behavioral deltas and architectural decision
- Task count and estimated risk areas
- If `workflow.autoPromptFlow` is `true`, run `specrule status <change-id> --banner` and append its 3-line **Chat-UI Flow Banner** asking whether to proceed with `/sr:execute <change-id>` (or isolate first via `specrule-worktree`).
