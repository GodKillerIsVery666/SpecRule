---
name: specrule-using
description: >-
  Entry-point router and operating discipline for SpecRule (fusing OpenSpec SDD governance
  with Superpowers TDD engineering execution). Invoke at the start of any non-trivial
  development task, feature request, bug fix, or refactoring in a SpecRule-enabled repository.
---

# Using SpecRule (SDD × TDD)

SpecRule unites **SDD (Spec-Driven Development)** and **TDD (Test-Driven Development)** into one CLI-enforced causal loop:
`Explicit Spec (Happy + Negative + Invariant)` → `Mechanically Verified TDD RED` → `GREEN + Scenario Traceability + Living Contract Guard` → `Independent Spec-Driven Blind Probe (strict)`.

## Language Protocol

1. **Commands stay in English**: CLI (`specrule ...` / `sr ...`), slash commands (`/sr:*`), and parser keywords (`## ADDED/MODIFIED/REMOVED/RENAMED Requirements`, `### Requirement:` / `### 需求:`, `#### Scenario [S1]:` / `#### 场景 [S1]:`, `### Invariant:` / `### 不变量:`).
2. **Docs & dialogue follow `specrule/config.yaml` → `language`**: `zh-CN` = Simplified Chinese prose; `en` = English; `auto` = mirror user language.

## Single Source of Truth & Executable Living Specs

- Never create `docs/plans/`, `docs/superplans/`, or `openspec/changes/`.
- Existing `Invariant`s are automatically injected at session start, `new`, `verify`, and `.review-brief.md`; run `specrule context [paths...]` anytime for full details (`<=80` lines).
- `archive`/`sync` automatically binds related test files & case baselines into `specrule/spec-index.json` (`contractTests`) and blocks silent deletion or test shrinkage (`CONTRACT_TEST_SHRINK`).

## Workflow Modes (`quick` vs `full`)

| Mode | When to Use | Exact SDD + TDD Flow |
| :--- | :--- | :--- |
| **`quick`** | Localized bugfix / chore (`<=3` prod files, `<=150` lines, no durable spec or high-risk domain change) | `specrule new <id> --mode quick` → fill the 10-line micro `spec.md` (`[S1]` happy + `[S2]` negative/boundary + `Invariant`; skip opening SKILL.md / proposal / tasks) → write `[S1]`/`[S2]`-tagged failing tests (`verify <id> --red --test "<cmd>"`) → implement → `specrule verify <id> --close --notes "<verified boundaries>"` (exit `2` once if negative tests/mappings missing; exit `4` auto-escalates high-risk to `full`). |
| **`full`** | New feature, API/business-rule change, brownfield evolution, or high-risk domain | `specrule context` → `specrule new <id> --mode full` → 1 parallel batch writing `proposal.md` (compact `## Design`; `design.md` optional), `specs/<cap>/spec.md` (`[S1]` happy + `[S2]` negative/boundary + `Invariant`), `tasks.md` (1–3 TDD groups) → `specrule validate <id> --strict` → Module-Batched TDD (`verify <id> --red` → implement without weakening RED blocks → `verify <id>`) → Tiered Review (`standard`: in-session `SECOND-PASS`; `strict`: 1 blind subagent runs `specrule probe <id>` for CLI receipt) → `specrule review <id> ...` → `specrule archive <id>`. |

## Inline Chat-UI Flow Banner

`new`, `verify`, `review`, and `archive` emit the canonical 3-line Flow Banner automatically when `workflow.autoPromptFlow: true` — mirror it in your reply without burning extra `status --banner` turns.
