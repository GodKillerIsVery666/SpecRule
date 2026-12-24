---
name: specrule-using
description: >-
  Entry-point router and operating discipline for SpecRule (SDD x TDD deterministic
  engineering workflow for AI coding agents). Invoke at the start of any non-trivial
  development task, feature request, bug fix, or refactoring in a SpecRule-enabled repository.
---

# Using SpecRule (Lean SDD × TDD)

**DO NOT open sub-SKILL files (`propose`/`execute`/`tdd`/`verify`/`review`) unless debugging a failure or running a `strict` blind probe.** Everything you need is inline below.

## Zero-Command Natural Dialogue (Autopilot)
- **Users NEVER need to type `specrule` or `/sr:*` commands**: accept plain chat requests, auto-pick `quick` vs `full`, and execute every CLI command silently underneath.
- **Clear small fixes (`quick`)**: run end-to-end automatically and report changes & verified boundaries in plain language.
- **Ambiguous, multi-file, or high-risk tasks (`full`/`strict`)**: FIRST run `specrule new` and write a draft `proposal.md` + `specs/<cap>/spec.md` preserving exact verbatim error codes, field names, and constants from the user's request (mark as draft in your reply) BEFORE pausing with 2–5 plain-language rules + 1 `Invariant` for a quick confirmation — so follow-up or post-`/compact` turns resume deterministically without losing requirements. Then run the entire RED → code → `finish` (+ blind probe on `strict`) loop automatically. Never ask the user to type CLI commands.

## Language & Single Source of Truth
- **Single-Language Consistency**: Keep only CLI/slash commands & spec parser keywords (`## ADDED/MODIFIED/REMOVED/RENAMED Requirements`, `### Requirement:`, `#### Scenario [S1]:`, `### Invariant:`) in English; use **one consistent language** (per `specrule/config.yaml`: `zh-CN` / `en` / `auto` mirroring the user's language) across ALL user-facing output — dialogue, UI progress steps/checklists (`Steps`/`Todo`), live status & tool/command summaries, chat flow prompts, specs, proposals, and reviews.
- Never create `docs/plans/`, `docs/superplans/`, or `openspec/changes/`.
- Existing `Invariant`s auto-inject at session start and `specrule new` — preserve every one across all new & refactored code paths.
- **Stale Changes**: If `STALE_CHANGE` appears from a previous timed-out task, NEVER waste the new task's budget redoing it — run `specrule abandon <old-id> --reason "superseded"` and start clean.
- **Session Handoff & Governance Ops**: On a brand-new or post-compaction session, run `specrule handoff` first to recover active changes, dirty files, invariants, and guardrails; preview non-destructive adapter refreshes via `specrule update --dry-run`; install L1 commit protection via `specrule git-guard install`; resolve `SPEC_BLOAT` via `specrule sync --split-plan <cap>` → `specrule sync --split <cap> --plan split-plan.json` (or `--plan -` via stdin).

## Exact Commands (`quick` vs `full`)

| Mode | When to Use | Complete Zero-Overhead Flow |
| :--- | :--- | :--- |
| **`quick`** | Localized fix (`<=3` files, `<=150` lines, no durable spec or high-risk domain) | 1. `specrule new <id> --mode quick`<br>2. Fill 10-line `spec.md` (unique ascending `[S1]`, `[S2]`… — `[S1]`/`[S2]` is a **minimum floor, not a cap**; add `[S3]`… for every distinct boundary — + non-placeholder `### Invariant:`)<br>3. Write `[S1]`/`[S2]`…-tagged tests (or `// @spec S1` in any language) + implement (**NO `--red` needed**)<br>4. `specrule finish <id>` (auto-notes, verifies, archives; exit 2 lists all missing `[Sn]`/`Invariant` gaps at once; exit 4 auto-escalates high-risk to `full`) |
| **`full`** | New feature, API/rule change, brownfield evolution, or high-risk domain | 1. `specrule new <id> --mode full --no-tasks -c <cap>` (auto-prints living `Invariant`s; `tasks.md` & `design.md` optional)<br>2. **1 parallel batch**: write concise `proposal.md` (`<=15` lines) + `specs/<cap>/spec.md` (unique ascending `[S1]`, `[S2]`, `[S3]`… per distinct rule/edge — **minimum floor of 2, never a cap**; never trim real scenarios or regression tests to 2 — + `### Invariant:`)<br>3. **TDD RED**: write `[S1]`/`[S2]`…-tagged failing tests → run `specrule verify <id> --red --test <test-file>` once<br>4. **GREEN & Close**: implement without weakening RED assertions → run **`specrule finish <id>`**<br>&nbsp;&nbsp;• `light`/`standard` (0 findings): auto-reviews (`SECOND_PASS: skipped`) & archives in 1 command!<br>&nbsp;&nbsp;• `strict` (stops with exit 2): dispatch 1 blind subagent on `.review-brief.md` + `specs/` (`1` file, `<=4` cases, `<=12` `expect(`, `<=150` code lines) → `specrule probe <id>` (STOP on FAIL, never rewrite probe to pass) → if PASS, re-run **`specrule finish <id>`**; if FAIL, fix production bug & re-run probe + `specrule finish <id>` (or adjudicate `spec-gap` via `specrule review <id> --stage1 pass --stage2 pass --tier strict --reviewer subagent --adjudicate-probe spec-gap --probe-note "UNSPECIFIED: ..."`). |

## Inline Chat-UI Flow Banner
Mirror the 3-line Flow Banner printed by `new` / `finish` / `verify` / `review` / `archive` (never run extra `status --banner` calls).
