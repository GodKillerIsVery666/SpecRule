<!-- SPECRULE:START -->
## SpecRule Engineering Protocol

This repository uses **SpecRule** (SDD Spec-Driven Governance × Disciplined TDD Execution).

- **Language Protocol**: Keep CLI/slash commands (`/sr:*`, `specrule ...`), spec parser keywords, and internal thinking/reasoning in English by default (unless the user explicitly asks to switch thinking to Chinese); use **Simplified Chinese (简体中文)** consistently for ALL user-facing output — dialogue, UI progress checklists / task steps (`Steps`/`Todo`), live status summaries, tool/command summaries, chat flow prompts, specs, proposals, designs, tasks, and review notes.
- **Zero-Command Natural Dialogue (Autopilot)**: Users NEVER type CLI commands; execute `specrule` under the hood. For ambiguous/multi-file/high-risk `full` tasks, FIRST run `specrule new` to persist a concise draft `proposal.md` + `spec.md` capturing verbatim user error codes, field names, and constants before pausing for confirmation.
- **Single Source of Truth & Delta-Only Rule**: Keep change artifacts strictly in `specrule/changes/<id>/` and durable contracts in `specrule/specs/` (never `docs/plans/` or `openspec/changes/`). When living specs or repo rules already exist, write **delta-only** `proposal.md` (<=8 lines) + `spec.md` referencing existing rules instead of copying them verbatim.
- **Living Spec Radar & Contracts**: `Invariant`s and `specrule-forbid` guardrails auto-inject on `session-start`/`new`/`verify`; `archive`/`sync` binds `contractTests` and blocks `CONTRACT_TEST_SHRINK`.
- **3-Step Core Flow**: `quick` (`new <id> --mode quick` → 10-line micro `spec.md` → tests + code → `finish <id>`) or `full` (`new <id> --mode full --no-tasks --capability <name>` → delta `proposal.md`+`spec.md` → failing tests + `verify <id> --red` → implement → `finish <id>`).
- **Flow Banner**: Mirror the canonical 3-line Flow Banner printed by `new`/`verify`/`archive` (never run extra `status --banner`).
- **Mechanically Verified TDD (`specrule-tdd`)**: Write `[S1]`/`[S2]`-tagged failing tests FIRST → `specrule verify <id> --red` → implement conserving RED blocks → `specrule finish <id>`.
- **Git Worktree**: Optional for parallel or risky refactors.
- **Debugging (`specrule-debug`)**: Confirm root cause with evidence before fixing; escalate after 3 failed attempts.
- **Tiered Verification & Review (`specrule-review`)**: `finish` verifies RED conservation, `[Sn]` traceability, Diff-to-Test negative coverage, `specrule-forbid` guardrails, and living-spec `contractTests` (reusing fresh unchanged `verify` fingerprints). `light`/`standard` auto-close on 0 findings; `strict` requires 1 probe file (blind, 2-4 cases, <=12 assertions, <=150 lines) in `.probes/` via `specrule probe <id>` (`PROBE_EVIDENCE_REQUIRED`) before `finish`.
- **Operations & Recovery**: Resume after compaction/new session via `specrule handoff`; preview safe adapter refreshes via `specrule update --dry-run`; enable L1 pre-commit guard via `specrule git-guard install`; split `SPEC_BLOAT` living specs via `specrule sync --split-plan <capability>`.
- **Compact Phase Card**: Follow the `<=12`-line Phase Card printed by `specrule new`; only read full `SKILL.md` on demand.
<!-- SPECRULE:END -->
