---
name: specrule-using
description: >-
  Entry-point router and operating discipline for SpecRule (fusing OpenSpec spec-driven
  governance with Superpowers engineering execution). Invoke at the start of any non-trivial
  development task, feature request, bug fix, or refactoring in a SpecRule-enabled repository
  to select the right workflow phase, mode (full vs quick), and language protocol.
---

# Using SpecRule

SpecRule fuses **Spec-Driven Governance** (living specs + delta changes + active spec radar) with **Disciplined Agentic Execution** (module-batched TDD, systematic debugging, fresh verification, and risk-tiered review).

## Language Protocol

1. **Commands stay in English**: CLI (`specrule ...` / `sr ...`), slash commands (`/sr:*`), and parser keywords (`## ADDED/MODIFIED/REMOVED/RENAMED Requirements`, `### Requirement:` / `### 需求:`, `#### Scenario:` / `#### 场景:`).
2. **Docs & dialogue follow `specrule/config.yaml` → `language`**: `zh-CN` = Simplified Chinese prose; `en` = English; `auto` = mirror user language.

## Single Source of Truth & Living Spec Radar

- Never create `docs/plans/`, `docs/superplans/`, or `openspec/changes/`.
- Active changes live strictly under `specrule/changes/<id>/` (`proposal.md`, optional `design.md`, delta `specs/`, `tasks.md`, `evidence.md`); durable contracts live in `specrule/specs/`.
- **Before editing an existing codebase**, run `specrule context [paths...]` (`<=80` lines) to surface matched living-spec invariants, recent decisions, and active change overlaps.

## Workflow Modes (`quick` vs `full`)

| Mode | When to Use | Exact Turn-Efficient Flow |
| :--- | :--- | :--- |
| **`quick`** | Localized bugfix / chore (`<=3` prod files, `<=150` lines, no durable spec or high-risk domain change) | `specrule new <id> --mode quick` → **DO NOT open any SKILL.md or create `proposal.md`/`tasks.md`** → TDD fix → `specrule verify <id> --close --notes "<summary>"` (verifies, light-reviews & archives in 1 step; auto-upgrades to `full` with exit `4` if risk/forbidden paths hit). |
| **`full`** | New feature, API/business-rule change, brownfield evolution, or high-risk domain | `specrule context` → `specrule new <id> --mode full` → 1 parallel batch writing `proposal.md` (with compact `## Design`; `design.md` is optional), `specs/<cap>/spec.md`, `tasks.md` (1–3 module TDD groups) → `specrule validate <id> --strict` → Module-Batched TDD → `specrule verify <id>` (auto-writes `.review-brief.md`) → Tiered Review (`standard`: in-session `SECOND-PASS`; `strict`: 1 blind probe subagent) → `specrule review <id> ...` → `specrule archive <id>` (auto-validates living specs). |

## Inline Chat-UI Flow Banner

When `workflow.autoPromptFlow: true` (default), `new`, `verify`, `review`, and `archive` emit the canonical 3-line Flow Banner automatically — **do NOT burn extra turns running `specrule status --banner` separately**; mirror the emitted 3-line banner in your reply.

## Skill Routing Table (Load On Demand in `full` Mode Only)

| Situation | Skill |
| :--- | :--- |
| Unclear requirements or architectural trade-offs | `specrule-explore` |
| Authoring proposal, delta specs & module TDD tasks | `specrule-propose` |
| Isolating risky work in a dedicated git worktree | `specrule-worktree` |
| Implementing tasks via Module-Batched TDD | `specrule-execute` / `specrule-tdd` |
| Investigating a bug, test failure, or hung command | `specrule-debug` |
| Final verification gate | `specrule-verify` |
| Risk-tiered review (`standard` in-session / `strict` blind probes) | `specrule-review` |
| Mid-flight spec sync or final archive | `specrule sync` / `specrule-archive` |

## Anti-Rationalization Rules

- "Skip `specrule context` and guess existing rules" → **NO.** One CLI call surfaces hidden invariants in seconds.
- "Claim done without running `specrule verify`" → **NO.** Fresh workspace fingerprint proof is mandatory.
- "Downgrade `strict` review or skip probes on auth/payment/crypto" → **NO.** CLI enforces tier floors deterministically.
