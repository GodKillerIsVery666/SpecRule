---
name: specrule-review
description: >-
  Run SpecRule's CLI-backed tiered review gate using `.review-brief.md` (with Diff-to-Test
  X-Ray, Scenario traceability, RED conservation, and living-spec invariants) and `specrule probe`
  tamper-evident adversarial probe receipts on strict changes.
---

# SpecRule Tiered Code Review (`v0.5.0`)

> Follow the **Language Protocol** from `specrule-using`.

## Step 0: Read `.review-brief.md` (Pre-Written by `specrule verify`)

`specrule verify <change-id>` automatically writes `specrule/changes/<change-id>/.review-brief.md` containing:
- Tier, behavior domains, and required **Failure-Class Checklist**
- **Diff-to-Test 3-line X-Ray** (exports coverage, `throw`/guards vs negative assertions, test delta)
- **TDD RED receipt status** & **Unmapped `[Sn]` Scenarios**
- Matched **Living-Spec Invariants** & inline `-U3` production diffs

## Three-Tier Execution Matrix

| Tier | Trigger | Execution Mode | Budget |
| :--- | :--- | :--- | :---: |
| **`light`** | Clean `quick` or localized low-risk `full` | **`quick`**: closed via `specrule verify <id> --close --notes "<verified boundaries>"` (enforces 10-line micro `spec.md` `[S1]/[S2]` + Diff-to-Test negative gate). **`full`+`light`**: in-session Stage 1 + Stage 2 (`--reviewer host`). | `<=40` lines |
| **`standard`** | Medium scope (`>3` prod files or `>150` lines) or domain-sensitive paths | **In-Session Stage 1 + Adversarial `SECOND-PASS` (`--reviewer host`)**: Inspect `.review-brief.md`, Diff-to-Test X-Ray, unmapped scenarios, and failure-class checklist. Fix any gaps first; if machine signals expose severe risk gaps, escalate to a blind probe subagent. | `<=60` lines |
| **`strict`** | High-risk domains (`auth/security/crypto/migration/payment/refund/shell`/`riskGlobs`) or `>=700` prod lines & `>=5` prod files | **1 Fresh Blind Subagent + CLI-Verified `specrule probe <id>` (`--reviewer subagent`)**: Dispatch ONE fresh blind subagent using `references/spec-reviewer-prompt.md` (**NEVER pass `design.md` or `tests/`**). The blind subagent writes `>=2` executable adversarial probe cases under `specrule/changes/<id>/.probes/__sr_probe_*.test.*` testing ONLY public production APIs, and executes **`specrule probe <change-id>`** (CLI checks anti-empty assertions, forbids `tests/` imports, verifies production code fingerprint unchanged before/after, and writes `.probes/receipt.json`). `specrule review --tier strict --stage2 pass` **hard-rejects (`PROBE_EVIDENCE_REQUIRED`)** without a fresh passing probe receipt! | `<=80` lines |

## Defect Promotion & Bounded Refresh

- If `specrule probe <id>` catches a real defect: run **`specrule probe <id> --promote`** to graduate the failing probe into `tests/` permanently, fix via TDD, re-verify, and re-run `specrule probe <id>`.
- For non-`strict` small post-review `IMPORTANT` fixes (`<=2` prod files, `<=40` lines, zero strict risk, zero shrunk tests): re-bind once via **`specrule verify <id> --refresh-review`**.

## Record Deterministic Verdict

- **`light` / `standard`**: `specrule review <id> --stage1 pass --stage2 pass --tier <light|standard> --reviewer host --notes "<summary>"`
- **`strict`** (after `specrule probe <id>` passes): `specrule review <id> --stage1 pass --stage2 pass --tier strict --reviewer subagent --notes "<summary>"`
