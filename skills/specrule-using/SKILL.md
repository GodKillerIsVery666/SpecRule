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

## Language Protocol (English Commands & Logic Core + User-Language Docs & Chat)

1. **Commands stay in English**: Always keep CLI commands (`specrule ...` / `sr ...`), slash commands (`/sr:explore`, `/sr:propose`, `/sr:execute`, `/sr:debug`, `/sr:verify`, `/sr:review`, `/sr:sync`, `/sr:archive`), and skill/code identifiers in English.
2. **Docs, plans & dialogue follow configured language**: Read `specrule/config.yaml` (if present) and inspect `language`:
   - `zh-CN`: Conduct ALL discussions, questions, flow prompts, `proposal.md`, `design.md`, requirement/scenario prose, `tasks.md`, and review summaries in **Simplified Chinese (简体中文)** for effortless human reading.
   - `en`: Conduct all dialogue and documentation in **English**.
   - `auto`: Mirror the user's primary conversation language.
3. **Never weaken discipline across languages**: Follow all engineering rules, iron laws, and verification gates strictly as written.
4. **Parser-safe Spec structure**:
   - Delta sections (always English keywords): `## ADDED Requirements`, `## MODIFIED Requirements`, `## REMOVED Requirements`, `## RENAMED Requirements`
   - Requirements & Scenarios (English OR Chinese headings both supported deterministically): `### Requirement: <Title>` (or `### 需求: <Title>`), `#### Scenario: <Title>` (or `#### 场景: <Title>`)

## Chat-UI Automatic Flow Prompting Protocol

When `workflow.autoPromptFlow` is `true` in `specrule/config.yaml` (default `true`; skip when `false`), **automatically append a compact 3-line Flow Banner at the end of every phase or milestone reply** in the user's configured language.
Prefer running `specrule status <change-id> --banner` and pasting its exact 3-line output (zero format drift):

- Example (`language: zh-CN`):
  ```text
  📍 [SpecRule 流程] 变更 `add-auth`（full）｜当前阶段：Propose（提案与微任务）（任务 0/4）
  进度：Explore ✔ → [Propose] → Execute → Verify → Review → Archive
  👉 下一步：回复「开始执行」或输入 `/sr:execute add-auth` 进入 TDD 执行（如需隔离分支可说「先建 worktree」）。
  ```
- Example (`language: en`):
  ```text
  📍 [SpecRule Flow] Change `add-auth` (full) | Stage: Propose (Tasks 0/4)
  Progress: Explore ✔ → [Propose] → Execute → Verify → Review → Archive
  👉 Next: Reply "start" or run `/sr:execute add-auth` to begin TDD execution.
  ```
- Keep it concise (3 lines max) and strictly respect `workflow.autoPromptFlow: false`.

## Single Source of Truth Rule

- NEVER create parallel planning files under `docs/plans/`, `docs/superplans/`, `openspec/changes/`, or ad-hoc scratch directories.
- ALL active change planning and evidence live strictly under `specrule/changes/<change-id>/`:
  - `proposal.md` — Why, scope, impact, success criteria
  - `design.md` — Brainstormed trade-offs, architecture, TDD strategy (`full` mode)
  - `specs/<capability>/spec.md` — Delta Specs (`full` mode)
  - `tasks.md` — Bite-sized (2–5 min) TDD-ready checklist with exact file paths
  - `evidence.md` — Fresh command verification logs and two-stage review results
- Durable system behavior lives under `specrule/specs/<capability>/spec.md`.

## Selecting Mode: `full` vs `quick`

Choose the mode by **behavioral contract impact** (not just file count):
- **`full` mode** (any change that adds or alters durable external behavior, business rules, APIs, or cross-module architecture — even if implemented in a single core file — so `specrule/specs/` never drifts):
  `specrule-explore` → `specrule-propose` → (`specrule-worktree`) → `specrule-execute` + `specrule-tdd` → `specrule-verify` → `specrule-review` → `specrule-archive`
- **`quick` mode** (localized bug fixes, UI styling tweaks, logging/config/docs chores, or internal refactors that do NOT alter durable behavioral specs; `<=3` prod files, `<=150` lines, no sensitive migration/workflow/manifest paths):
  `specrule new <id> --mode quick` → lightweight `proposal.md` + `tasks.md` → `specrule-debug` / `specrule-tdd` → `specrule-verify` → light Stage 2 self-review (`specrule review <id> --tier light --no-stage1 --stage2 pass --notes "..."`) → `specrule archive <id> --skip-specs` (if scope expands mid-flight, upgrade one-way via `specrule mode <id> full`).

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
| Promoting stable Delta Specs mid-flight without archiving yet | `specrule sync <change-id>` (`/sr:sync`) |
| Previewing spec diff, merging deltas, archiving, and finishing branch | `specrule-archive` |

## Turn-Efficiency & Batch Skill Loading

Keep round-trip turns lean (especially important on higher-latency models) without weakening any discipline:
- **Start with the single-screen Phase Card**: `specrule new <id>` automatically echoes the Phase Card, and `specrule phase [change-id] --brief` prints a concise `<=30`-line card tailored to the active phase. In **`quick` mode**, stay self-contained on the Phase Card and the review tier summary echoed by `specrule verify` without opening every full `SKILL.md`.
- **Load full skills on demand in one parallel batch** (`full` mode) and **avoid re-reading an already-loaded `SKILL.md`** in the same session (exception: ALWAYS re-read after context compaction or if the skill file changed).
- **Batch independent file reads and artifact writes in parallel** instead of spending 6–10 sequential turns reading/writing one file per turn.

## Anti-Rationalization Rules

- "This looks simple, I'll skip checking specs and edit directly" → **NO.** Even quick fixes need a clear scope, reproduction/test, and fresh verification.
- "I already explained the plan in chat, no need to write `specrule/changes/`" → **NO.** Chat history compacts and drifts; repository artifacts survive sessions.
- "Tests probably pass based on my reading of the code" → **NO.** Read `specrule-verify` — run `specrule verify <change-id>` (or the actual test/build commands) and inspect output first.
- "I implemented it cleanly, so I can skip review or pick my own lighter tier" → **NO.** Always run `specrule review <id> --plan` first and execute the CLI-computed tier (`light` / `standard` / `strict`) per `specrule-review`.
- "The user knows the workflow, no need to show next-step guidance" → **NO.** Always append the 3-line Chat-UI Flow Banner when `autoPromptFlow` is enabled.
