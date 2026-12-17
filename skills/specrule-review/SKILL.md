---
name: specrule-review
description: >-
  Run SpecRule's risk-calibrated review gate using the `.review-brief.md` auto-written by
  `specrule verify`: 1-step quick closure for `light`, in-session Stage 1 + adversarial
  SECOND-PASS for `standard`, and 1 fresh blind subagent with executable adversarial probes
  for `strict` high-risk domains.
---

# SpecRule Tiered Code Review

> Follow the **Language Protocol** from `specrule-using`.

## Step 0: Read `.review-brief.md` (Already Written by `specrule verify`)

When `specrule verify <change-id>` passes, it prints the deterministic **`Next Review Tier`** and automatically writes `specrule/changes/<change-id>/.review-brief.md` (inline `-U3` diffs, untracked previews, delta spec outline, and matched living-spec invariants). **You do NOT need to run `specrule review --plan --brief` again** unless you want a refreshed preview.

## Three-Tier Review Matrix (`v0.4.0`)

| Tier | CLI-Computed Trigger | Execution Mode | Budget |
| :--- | :--- | :--- | :---: |
| **`light`** | Localized low-risk change (`<=3` prod files, `<=150` lines) or clean `quick` | **`quick`**: closed in 1 command via `specrule verify <id> --close --notes "..."`. **`full`+`light`**: in-session Stage 1 + Stage 2 (`--reviewer host`). | `<=40` lines |
| **`standard`** | Medium scope (`>3` prod files or `>150` lines) OR domain-sensitive paths (ledger/currency/tax/workflow/parser/store) | **In-Session Stage 1 + Adversarial `SECOND-PASS` (`--reviewer host`, ZERO subagent cold-start)**: Read `.review-brief.md` + any truncated files. Verify Stage 1 (every `#### Scenario:` + matched living-spec invariant) first, then switch hats to a skeptical reviewer and perform an explicit adversarial `SECOND-PASS` probing edge cases, rounding, error paths, and concurrency. | `<=60` lines |
| **`strict`** | High-risk domains (auth/security/crypto/migration/payment/refund/shell exec/`workflow.riskGlobs`) OR large multi-file diff (`>=700` prod lines AND `>=5` prod files) | **1 Fresh Blind Subagent + Executable Adversarial Probes (`--reviewer subagent`)**: Dispatch **ONE** fresh blind subagent using `references/spec-reviewer-prompt.md` (`STRICT_BLIND_PROBE`). Feed `.review-brief.md` + `proposal.md` + delta `specs/` + `evidence.md` — **NEVER pass `design.md`** (anti-anchoring!). The blind subagent audits Stage 1 + Stage 2 AND writes **2–3 executable adversarial probe tests** under `specrule/changes/<id>/.probes/__sr_probe_*.test.*`, runs ONLY those probe files (`<=60s`), and reports real execution findings. *(Dispatch a 2nd blind subagent ONLY if BLOCKING defects require re-verification!)* | `<=80` lines |

## Mandatory Guardrails

1. **Objective `CRITICAL / BLOCKING` Line**: Any violated `#### Scenario:`, broken living-spec invariant, wrong runtime output, precision/rounding bug, persistence/crash-atomicity flaw, concurrency race, or auth/IDOR/secret-leak vulnerability MUST be `CRITICAL / BLOCKING` (never downgraded to `IMPORTANT`).
2. **Strict Probe Discipline (`strict` tier)**:
   - Blind subagent MUST NOT read `design.md`, run `git` commands, edit production code, or re-run the existing test suite.
   - Probe files live strictly in `specrule/changes/<id>/.probes/__sr_probe_*.test.*` (excluded from fingerprints and auto-cleaned by `specrule archive`).
   - Run ONLY the probe file(s) (`<=60s`); confirm production code was untouched. Any failing probe exposing a real bug = `CRITICAL / BLOCKING` (promote the repro into the main `tests/` suite when fixing via TDD!).
3. **Zero Nit Loops & Bounded Post-Review Refresh**:
   - Max **1** blind re-review pass for `CRITICAL / BLOCKING` fixes only.
   - For non-`strict` changes: if you fix minor `IMPORTANT` items after passing review (`<=2` prod files, `<=40` lines, zero strict risk hits, zero deleted tests), run **`specrule verify <id> --refresh-review`** once to re-bind the review fingerprint cleanly without repeating full review.
   - Record deferred non-blocking items via repeatable `--defer "<item>"` (CLI blocks `CRITICAL`/`BLOCKING` in `--defer` and blocks non-TTY `--defer-approved`).
4. **Honest Single-Context Fallback (`strict` on hosts without subagents)**:
   - If the host cannot spawn subagents, execute Stage 1 + adversarial `SECOND-PASS` + executable `.probes/` tests in-session and record with `--reviewer self-fallback --allow-degraded` (only with user approval).

## Record Deterministic Verdict

- **`light` / `standard` (`full` mode)**:
  ```bash
  specrule review <change-id> --stage1 pass --stage2 pass --tier <light|standard> --reviewer host --notes "<concise Stage 1 + SECOND-PASS verdict>"
  ```
- **`strict` (`full` mode)**:
  ```bash
  specrule review <change-id> --stage1 pass --stage2 pass --tier strict --reviewer subagent --notes "<concise Stage 1 + Stage 2 + probe summary>"
  ```
*(Inline 3-line Flow Banner is emitted automatically — proceed straight to `specrule archive <change-id>`!)*
