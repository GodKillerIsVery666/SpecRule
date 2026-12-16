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

`specrule verify` executes configured verification commands, inspects exit codes and complete outputs, and appends a timestamped verification entry automatically to `specrule/changes/<change-id>/evidence.md`.

If running commands manually without `specrule verify`, read the complete output, confirm exit code `0`, and append the exact command, exit code, and pass summary to `evidence.md`.

## Red Flags (STOP Immediately)
- You edited even one line after the last test run → Re-run `specrule verify` now.
- A test failed and you are tempted to weaken the assertion instead of fixing the code → Switch to `specrule-debug`.
- You are about to tell the user "Done!" without fresh evidence in `evidence.md` → Record evidence first.

## Next Step
Once Gate A and Gate B both pass with fresh evidence recorded, proceed to **`specrule-review`**.
