---
name: specrule-verify
description: >-
  Enforce Verification Before Completion by running `specrule verify <change-id>` (fresh
  test, lint, and build commands) and cross-checking every requirement and scenario in the
  active SpecRule change before recording verifiable evidence in evidence.md. Use before
  claiming any task or change is done.
---

# SpecRule Verification Gate

## THE IRON LAW

```text
NO COMPLETION CLAIMS WITHOUT FRESH VERIFICATION EVIDENCE.
```

Words like "should work", "looks good", "probably passes", or relying on a test run from *before* your last edit are strictly forbidden.

## Dual Verification Checklist

SpecRule verifies **both** behavioral contracts (OpenSpec) and execution proofs (Superpowers):

### Gate A: Structural & Spec Completeness
1. Run `specrule validate <change-id> --strict` and confirm **0 errors**.
2. Open `specrule/changes/<change-id>/tasks.md` and confirm every task is checked `- [x]` (or explain any explicitly deferred item).
3. Open every delta spec under `specrule/changes/<change-id>/specs/*/spec.md` and trace **every Requirement and every Scenario** to:
   - The implementing code file(s)
   - The automated test(s) that verify that scenario

### Gate B: Deterministic Fresh Command Execution
Prefer running the deterministic CLI verifier after your final code edit:
```bash
specrule verify <change-id>
```
(Or pass explicit overrides: `specrule verify <change-id> --test "npm test" --build "npm run build"`.)

`specrule verify` executes configured verification commands, inspects exit codes and complete outputs, records a **Git workspace fingerprint**, and appends a timestamped verification entry automatically to `specrule/changes/<change-id>/evidence.md`.
Any code edit after verification automatically marks the previous run as **STALE** and blocks `specrule archive` until `specrule verify` is re-run!

If running commands manually without `specrule verify`, read the complete output, confirm exit code `0`, and append the exact command, exit code, and pass summary to `evidence.md`.

## Common Rationalizations (All Invalid)
| Excuse | Reality |
| :--- | :--- |
| "I only changed a comment / one line after running tests" | One-line edits break builds constantly. Re-run `specrule verify` so the fingerprint is fresh. |
| "The linter passed, so tests should pass too" | Lint ≠ runtime tests ≠ build. Every configured verification gate must exit `0`. |
| "Earlier tests passed before this refactor" | Pre-edit results are stale evidence and violate the Iron Law. |

## Red Flags (STOP Immediately)
- You edited even one line after the last test run → Re-run `specrule verify` now.
- A test failed and you are tempted to weaken the assertion instead of fixing the code → Switch to `specrule-debug`.
- You are about to tell the user "Done!" without fresh passing evidence in `evidence.md` → Record evidence first.

## Next Step (with Chat-UI Flow Banner)
Once Gate A and Gate B both pass with fresh evidence recorded, if `workflow.autoPromptFlow` is `true`, run `specrule status <change-id> --banner` and append its 3-line **Chat-UI Flow Banner** guiding the user into **`specrule-review`** (`/sr:review <change-id>`).
