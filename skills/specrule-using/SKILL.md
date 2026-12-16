---
name: specrule-using
description: >-
  Entry-point router and operating discipline for SpecRule (fusing OpenSpec spec-driven
  governance with Superpowers engineering execution). Invoke at the start of any non-trivial
  development task, feature request, bug fix, or refactoring in a SpecRule-enabled repository
  to select the right workflow phase, mode (full vs quick), and language protocol.
---

# Using SpecRule

SpecRule fuses **Spec-Driven Governance** (durable living specs + delta changes) with
**Disciplined Agentic Execution** (Socratic exploration, strict TDD, systematic debugging,
fresh verification evidence, and two-stage code review) into a single, conflict-free workflow.

## Language Protocol (English Logic Core + User-Language Output)

1. Read `specrule/config.yaml` (if present) and inspect `language`:
   - `zh-CN`: Conduct ALL discussions, questions, explanations, `proposal.md`, `design.md`,
     requirement descriptions, `tasks.md`, and review summaries in **Simplified Chinese (简体中文)**.
   - `en`: Conduct all dialogue and documentation in **English**.
   - `auto`: Mirror the user's primary conversation language.
2. Follow all engineering rules, iron laws, and verification gates in these skills strictly
   as written — never weaken discipline when translating or responding in another language.
3. Keep structural Spec markers parseable by `specrule validate`, `specrule diff`, and `specrule archive`:
   - Delta sections: `## ADDED Requirements`, `## MODIFIED Requirements`, `## REMOVED Requirements`, `## RENAMED Requirements`
   - Requirements: `### Requirement: <Title>` (or `### 需求: <Title>`)
   - Scenarios: `#### Scenario: <Title>` (or `#### 场景: <Title>`)

## Single Source of Truth Rule

- NEVER create parallel planning files under `docs/plans/`, `docs/superplans/`, or ad-hoc scratch directories.
- ALL active change planning and evidence live strictly under `specrule/changes/<change-id>/`:
  - `proposal.md` — Why, scope, impact, success criteria
  - `design.md` — Brainstormed trade-offs, architecture, TDD strategy (`full` mode)
  - `specs/<capability>/spec.md` — Delta Specs (`full` mode)
  - `tasks.md` — Bite-sized (2–5 min) TDD-ready checklist with exact file paths
  - `evidence.md` — Fresh command verification logs and two-stage review results
- Durable system behavior lives under `specrule/specs/<capability>/spec.md`.

## Selecting Mode: `full` vs `quick`

Choose the lightest mode that keeps quality high:
- **`full` mode** (new features, architectural changes, cross-module refactors, breaking API changes):
  `specrule-explore` → `specrule-propose` → (`specrule-worktree`) → `specrule-execute` + `specrule-tdd` → `specrule-verify` → `specrule-review` → `specrule-archive`
- **`quick` mode** (localized bug fixes, single-file tweaks, small docs/config updates):
  Create a quick change (`specrule new <id> --mode quick`) with lightweight `proposal.md` + `tasks.md` → `specrule-debug` / `specrule-tdd` → `specrule-verify` → `specrule-archive --skip-specs`

## Skill Routing Table

| Situation | Invoke Skill |
| :--- | :--- |
| Unclear requirements, new feature idea, or architectural decision | `specrule-explore` |
| Direction agreed; need specs, design, and micro-task breakdown | `specrule-propose` |
| Want an isolated branch/directory before editing code | `specrule-worktree` |
| Ready to implement approved tasks in `tasks.md` | `specrule-execute` |
| Writing or changing any production behavior | `specrule-tdd` |
| Investigating a bug, test failure, or unexpected runtime error | `specrule-debug` |
| Before claiming ANY task, fix, or change is complete | `specrule-verify` |
| Reviewing completed implementation against specs and quality bar | `specrule-review` |
| Previewing spec diff, merging deltas, archiving, and finishing branch | `specrule-archive` |

## Anti-Rationalization Rules

- "This looks simple, I'll skip checking specs and edit directly" → **NO.** Even quick fixes need a clear scope, reproduction/test, and fresh verification.
- "I already explained the plan in chat, no need to write `specrule/changes/`" → **NO.** Chat history compacts and drifts; repository artifacts survive sessions.
- "Tests probably pass based on my reading of the code" → **NO.** Read `specrule-verify` — run `specrule verify <change-id>` (or the actual test/build commands) and inspect output first.
