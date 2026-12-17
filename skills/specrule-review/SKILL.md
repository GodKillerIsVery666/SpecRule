---
name: specrule-review
description: >-
  Run SpecRule's CLI-tiered Two-Stage Code Review gate (Stage 1: Spec Compliance against
  proposal and delta specs; Stage 2: Code Quality, security, and maintainability) and record
  deterministic verdicts. Use after specrule-verify passes and before specrule-archive.
---

# SpecRule Two-Stage Review

Every completed change passes through structured review before archiving.
In `full` mode, Stage 1 (Spec Compliance) ALWAYS runs before Stage 2 (Code Quality).
Never polish code style while spec requirements are still missing or wrong.

> Follow the **Language Protocol** from `specrule-using`.

## Step 0: Check Deterministic Review Plan & Bounded Brief (Mandatory First Step)

When `specrule verify <change-id>` passes, it already prints the single-source `Review Tier` summary (including any `QUICK_RISK_EXCEEDED` / `QUICK_FORBIDDEN_PATH` warnings).
- In **`quick` + `light`** mode (with zero risk escalation warnings), proceed directly to the light Stage 2 checklist and record the verdict without an extra `--plan` round-trip.
- For **`standard` / `strict`** (or any escalated `quick` change), run:
```bash
specrule review <change-id> --plan --brief
```
This deterministically computes and packages:
- **`computedTier`**: `light` | `standard` | `strict` via `tier = max(riskFloor, sizeFloor)`
- **Exact changed production files AND untracked files** (critical: `git diff` alone misses newly created untracked TDD files!)
- **Bounded `<=250`-line Review Brief** (`--brief`): inline `-U3` production diffs, short untracked production file previews, explicit `Truncated/Omitted Files (MUST read directly)` list, and delta spec outline — **inject this brief verbatim into every blind reviewer subagent prompt**!
- **Output budget** (`<=40` / `<=60` / `<=80` lines)
- **Quick-mode scope locks** (alerts if a `quick` change should upgrade via `specrule mode <change-id> full`)

## Three-Tier Review Execution Matrix (2 Blind Modes: C / A)

| Tier | CLI-Computed Scope & Risk | Execution Mode | Budget |
| :--- | :--- | :--- | :---: |
| **`light`** | Low-risk localized change (`<=3` prod files, `<=150` lines), or `quick` mode | **In-session structured review** (zero subagents). In `quick` mode, skip Stage 1 (`--no-stage1`) and execute Stage 2 checklist directly. | `<=40` lines |
| **`standard`** *(Default)* | Normal features, general APIs, multi-scenario specs (`>=6` scenarios), or domain-sensitive small diffs (e.g. rounding/currency/workflow) | **Mode C — 1 Fresh Blind Subagent**: Dispatch ONE isolated subagent using `references/spec-reviewer-prompt.md` (Mode C; parallel-read all inputs once without re-reading diffs). It MUST output `STAGE1: PASS` or `STAGE1: FAIL (BLOCKING)` first; if FAIL, STOP immediately and skip Stage 2; if PASS, immediately perform Stage 2 in the same fresh blind context. | `<=60` lines |
| **`strict`** | High-risk domains (auth/security/crypto/migrations/payment tx/shell exec/`workflow.riskGlobs`), `>=400` prod lines, or user `--strict` | **Mode A — 2 Serial Fresh Blind Subagents**: Dispatch Stage 1 (`references/spec-reviewer-prompt.md`, Stage 1 only); only after Stage 1 returns `PASS`, dispatch Stage 2 (`references/quality-reviewer-prompt.md`, without feeding Stage 1 prose). | `<=80` lines |

### Mandatory Speed & Integrity Guardrails
1. **No Shell / Git / Test Commands Inside Reviewers (`<=2` Tool Turns)**: Inject `specrule review <change-id> --plan --brief` directly into every blind reviewer subagent prompt. Reviewers MUST NOT run `git status/diff/log` or test/lint/build commands — read ONLY missing change artifacts + `Truncated/Omitted Files` in 1 parallel batch, then emit the verdict immediately.
2. **Always Include Untracked Files**: Pass the injected `--brief` (which includes untracked production previews and truncated file paths) so newly created TDD files are never missed.
3. **Never Bias Reviewers**: Pass ONLY the `--brief`, change artifacts, and truncated files — never pass implementer excuses or chat history.
4. **Strict Re-Review Cap, Single-Batch `IMPORTANT` Rule & Objective Blocking Line (Zero Nit Loops)**:
   - **Objective `CRITICAL / BLOCKING` Criterion**: ANY violated `#### Scenario:`, wrong runtime output, precision/rounding bug, persistence/data-loss flaw, state-machine/concurrency defect, or permission/security gap MUST be classified **`CRITICAL / BLOCKING`** (NEVER downgraded to `IMPORTANT`). `IMPORTANT` is strictly for non-blocking maintainability or secondary enhancements when all primary scenarios already pass.
   - Re-dispatching a blind reviewer subagent is permitted **ONLY for `CRITICAL / BLOCKING` findings**, capped at **at most 1 blind re-review pass**. If blocking issues still remain after 1 re-review, STOP and escalate to the user for decision rather than looping indefinitely.
   - **Single-Batch `IMPORTANT` Cap**: When zero `CRITICAL / BLOCKING` findings remain, merge ALL chosen `IMPORTANT` code edits AND any `design.md` / delta `specs/` updates into **1 single edit batch** and run **`specrule verify <change-id>` ONLY ONCE** afterward (NEVER run `verify` repeatedly for incremental non-blocking tweaks, and NEVER spawn another blind subagent).
   - **Structured Non-Blocking Deferrals (No Autonomous Self-Approval)**: Record any deferred non-blocking `IMPORTANT` items via repeatable `--defer "<item>"` (CLI strictly rejects `CRITICAL` / `BLOCKING` tags inside `--defer`, persists them into `.specrule.yaml` & `evidence.md`, warns on 1–3 unapproved items, and requires interactive human confirmation if `>3` items are deferred). **Autonomous agents MUST NEVER pass `--defer-approved` without explicit human confirmation in an interactive terminal.** Keep free-text `--notes` concise (`FIXED: <item> (<file:line>)`).
5. **Honest Single-Context Fallback (Hosts Without Subagents)**:
   - On hosts without subagent support, execute Stage 1 then Stage 2 in-session, then perform an explicit **`SECOND-PASS`** re-read of the raw diff + untracked files (`SECOND-PASS: <new findings or clean>`).
   - Record with `--reviewer self-fallback` (and `--allow-degraded` only if user explicitly approves a degraded `strict`-tier review).

If ANY `CRITICAL / BLOCKING` issue is found in any tier: fix it via TDD, re-run `specrule verify <change-id>`, and run at most 1 targeted re-verification of the failing stage (escalate to user if still blocked).

## Stage 1 — Spec Compliance Review (Mandatory in `full` Mode)

Compare `git diff`, untracked files, and `specrule diff <change-id>` against `proposal.md`, `design.md`, and every delta spec in `specrule/changes/<id>/specs/`:
1. **Completeness**: Every `ADDED` / `MODIFIED` requirement and every `#### Scenario:` is implemented AND tested.
2. **Removals & Renames**: `REMOVED` behaviors are cleanly removed; `RENAMED` targets stay consistent.
3. **Scope Discipline**: No unrequested bonus features, unrelated edits, or silent deviations from `design.md`.
4. **Spec Sync**: Any legitimate divergence is synced back into `design.md` / delta `specs/` with user approval.

## Stage 2 — Code Quality & Risk Review

Review the full diff + untracked files critically as a staff engineer:
- **Correctness & Edge Cases**: null/empty/negative/boundary inputs, rounding/precision, error paths, race conditions, Windows/POSIX path handling.
- **Security**: injection, path traversal, secret exposure, unsafe shell execution, trust/permission boundaries.
- **Architecture & Maintainability**: clean module boundaries, minimal duplication, clear types, no dead code.
- **Test Rigor**: tests assert observable behavior (happy + failure/boundary paths), not brittle mocks.

## Receiving Review Feedback (Anti-Sycophancy Protocol)

- Verify every finding technically against the codebase and specs before agreeing.
- Never blindly say "You're right!" to an inaccurate critique — explain the concrete technical trade-off calmly.
- For valid `CRITICAL / BLOCKING` findings: fix via TDD, run `specrule verify <change-id>`, and re-verify (max 1 blind re-review). For valid `IMPORTANT` findings you choose to fix in-session: batch all edits first and run `specrule verify <change-id>` **once** (no extra blind subagent round). Completion requires zero `CRITICAL / BLOCKING` findings and a fresh passing `verify` fingerprint.

## Record Deterministic Verdict & Next Step

Never rely on hand-written text markers in `evidence.md` — ALWAYS record via the CLI so the verdict is bound to both the current workspace code fingerprint AND change spec artifacts fingerprint:

- **`full` mode**:
  ```bash
  specrule review <change-id> --stage1 pass --stage2 pass --tier <light|standard|strict> --reviewer <subagent|host|self-fallback> --notes "<concise verdict>"
  ```
  *(Append repeatable `--defer "<non-blocking item>"` for any deferred non-blocking items; NEVER pass `--defer-approved` autonomously — that flag is strictly for interactive human confirmation.)*
- **`quick` mode** (light Stage 2 self-review):
  ```bash
  specrule review <change-id> --tier light --no-stage1 --stage2 pass --reviewer host --notes "<concise Stage 2 check>"
  ```

If `workflow.autoPromptFlow` is `true`, run `specrule status <change-id> --banner` and append its 3-line **Chat-UI Flow Banner** guiding the user into **`specrule-archive`**.
