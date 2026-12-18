<!-- SPECRULE:START -->
## SpecRule Engineering Protocol

This repository uses **SpecRule** (SDD Spec-Driven Governance × Disciplined TDD Execution).

- **Language Protocol**: Keep CLI/slash commands (`/sr:*`, `specrule ...`) and skill logic in English; conduct ALL dialogue and author specs, proposals, designs, tasks, reviews, and chat flow prompts in **Simplified Chinese (简体中文)**.
- **Zero-Command Natural Dialogue (Autopilot)**: Users NEVER need to type `specrule ...` or `/sr:*` commands. Accept plain natural-language requests, auto-select `quick` vs `full`, execute ALL `specrule` CLI commands yourself under the hood, and communicate in plain human language (for clear localized `quick` fixes, run end-to-end and summarize results; for ambiguous, multi-file, or high-risk `full` tasks, present 2–5 plain-language rules + 1 `Invariant` for a quick user confirmation before coding — never ask the user to manually type CLI commands).
- **Single Source of Truth**: Keep active change artifacts strictly in `specrule/changes/<change-id>/` and durable behavior + bound contract tests in `specrule/specs/`. Never create `docs/plans/`, `docs/superplans/`, or `openspec/changes/`.
- **Living Spec Contracts & Radar (`specrule context`)**: Living-spec `Invariant`s are auto-injected at session start, `new`, `verify`, and `.review-brief.md`; `archive`/`sync` auto-binds `contractTests` into `spec-index.json` and blocks deletion/shrinkage (`CONTRACT_TEST_SHRINK`).
- **Workflow Modes**: `quick` (`specrule new <id> --mode quick` → fill 10-line micro `spec.md` with unique `[S1]`/`[S2]` & `Invariant` → tests + code → `specrule finish <id>`) or `full` (`new <id> --mode full --no-tasks -c <cap>` → concise `proposal.md` + delta spec with unique `[S1]`/`[S2]`… & `Invariant` → TDD `verify --red` → implement → `specrule finish <id>`; `strict` runs 1 blind probe via `specrule probe <id>` then re-runs `finish`).
- **Inline Chat-UI Flow Banner**: `new`, `verify`, `review`, and `archive` print the canonical 3-line Flow Banner automatically (no separate `status --banner` call needed; mirror it in chat replies).
- **Mechanically Verified TDD (`specrule-tdd`)**: Write `[S1]`/`[S2]`-tagged failing tests FIRST → record RED via `specrule verify <id> --red --test "<cmd>"` → implement production code WITHOUT deleting/weakening RED test blocks → run `specrule verify <id>` once GREEN.
- **Git Worktree (`specrule-worktree`)**: Recommended for parallel or risky refactors.
- **Systematic Debugging (`specrule-debug`)**: Investigate root cause with evidence before fixing; escalate after 3 failed attempts.
- **Verification Before Completion (`specrule-verify`)**: Never claim done without running `specrule verify <id>` after your final edit.
- **Tiered SDD+TDD Verification & Review (`specrule-review`)**: `verify` checks RED→GREEN conservation, explicit `[Sn]` scenario traceability, Diff-to-Test negative coverage, and living-spec contract test integrity, and auto-writes `.review-brief.md`. `quick` closes via `verify <id> --close --notes "<verified boundaries>"` (exit 2 once on missing boundaries, exit 4 on high-risk); `standard` runs in-session Stage 1 + `SECOND-PASS`; `strict` dispatches 1 fresh blind subagent (NO `design.md` / `tests/`) to write >=2 probes in `.probes/` and run `specrule probe <id>` (hard gate `PROBE_EVIDENCE_REQUIRED`).
- **Compact Phase Card**: `specrule new` prints a `<=12`-line Phase Card (or run `specrule phase [id] --brief`); load full `.agents/skills/specrule-*/SKILL.md` only on demand in `full` mode.
<!-- SPECRULE:END -->
