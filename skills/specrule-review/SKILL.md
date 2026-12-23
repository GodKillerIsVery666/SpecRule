---
name: specrule-review
description: >-
  Run SpecRule's CLI-backed tiered review gate using `specrule finish` (auto-closing clean
  light/standard changes) and CLI-bounded `specrule probe` adversarial receipts on strict changes.
---

# SpecRule Tiered Code Review (`v0.10.7`)

> Follow `specrule-using`. Most `light`/`standard` changes close directly via **`specrule finish <id>`** without opening this file.

## Three-Tier Execution Matrix

| Tier | Trigger | Execution |
| :--- | :--- | :--- |
| **`light`** | Clean `quick` or localized low-risk `full` | **`specrule finish <id>`** verifies, records host review, and archives in 1 command. |
| **`standard`** | Medium scope (`>3` prod files or `>150` lines) or pure in-memory financial/parsing/domain paths | **`specrule finish <id>`** auto-skips `SECOND-PASS` and archives when 0 findings; if machine gaps or structural risks exist, inspect `.review-brief.md` (checking **Seams & TDD Anti-Patterns** — over-mocking, implementation-coupled tests, tautologies, or oracle mirroring; optionally using `references/quality-reviewer-prompt.md`), fix, and re-run `finish`. |
| **`strict`** | Hard security/auth/crypto/migration paths, risky content, or soft payment/refund paths paired with async I/O, auth, concurrency, or persistence | **`specrule finish <id>`** stops at exit 2 (`PROBE_EVIDENCE_REQUIRED`). Dispatch **1 blind subagent** (`references/spec-reviewer-prompt.md`, optional quality audit via `references/quality-reviewer-prompt.md`: `<=8` tool calls, 1 single file, 2-4 cases, `<=12` assertions, `<=150` lines, cite `[Sn]`/`Invariant`) → **`specrule probe <id>`** (60s cap, max 2 attempts; Python auto-falls back to `unittest`, Rust mounts `tests/sr_probe_exec_*.rs`, C#/Java/C++ support `probeTargetDir` / `// specrule-probe-dir:`). |

## Probe FAIL Handling (No Infinite Rewrite Loops)
- Subagent MUST STOP immediately on probe FAIL and report raw output to parent.
- **Real Bug**: parent runs `specrule probe <id> --promote`, fixes via TDD, re-verifies, and re-runs `specrule probe <id>` (attempt 2).
- **Spec Gap (`UNSPECIFIED`)**: parent records explicit disposition via `specrule review <id> --stage1 pass --stage2 pass --tier strict --reviewer subagent --adjudicate-probe spec-gap --probe-note "UNSPECIFIED: <reason>"` and archives.
