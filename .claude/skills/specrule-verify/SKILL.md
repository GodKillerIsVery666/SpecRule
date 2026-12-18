---
name: specrule-verify
description: >-
  Enforce Verification Before Completion via `specrule verify <change-id>`: records TDD
  `--red` receipts, verifies RED->GREEN conservation, scans explicit [Sn] scenario
  traceability and Diff-to-Test negative coverage, guards bound living-spec contract tests,
  auto-writes `.review-brief.md`, and closes clean `quick` changes via `--close`.
---

# SpecRule Verification Gate (`v0.5.0`)

## THE IRON LAW

```text
NO COMPLETION CLAIMS WITHOUT FRESH VERIFICATION EVIDENCE, INTACT CONTRACTS, AND CONSERVED RED TESTS.
```

## Key Verification Modes

- **Record TDD RED Receipt (Before Production Code)**:
  ```bash
  specrule verify <change-id> --red --test "<targeted test command>"
  ```
- **`quick` Mode Closure (1-Step SDD+TDD Gate)**:
  ```bash
  specrule verify <change-id> --close --notes "<explicitly state verified boundaries, >=15 chars>"
  ```
  - **Exit `2` (`QUICK_BOUNDARY_CHECK_REQUIRED`)**: One-time boundary/traceability gate fired because `[S1]`/`[S2]` micro-spec scenarios were unmapped or negative tests were missing for `parsing-boundary`/`numeric`/error-guard code. Add the missing negative tests and re-run `--close`.
  - **Exit `4` (`QUICK_ESCALATION_REQUIRED`)**: High-risk or forbidden path detected; CLI auto-upgraded to `full`.
- **`full` Mode Verification**:
  ```bash
  specrule verify <change-id>
  ```
  - Verifies Gate A (spec validation), Gate B (test/lint/build with hang detection), RED→GREEN block conservation, explicit `[Sn]` traceability, 3-line Diff-to-Test X-Ray, and bound living-spec contract integrity (`CONTRACT_TEST_SHRINK`), and auto-writes `.review-brief.md` + inline 3-line Flow Banner.
- **Bounded Post-Review IMPORTANT Fix Refresh (non-`strict`, max 1x)**:
  ```bash
  specrule verify <change-id> --refresh-review
  ```

## Exit Codes

- `0`: Passed. | `1`: Failed / `CONTRACT_TEST_SHRINK` / generic notes. | `2`: One-time `quick` boundary/traceability gate. | `3`: Untrusted repo commands (`--trust`). | `4`: `quick` high-risk escalation to `full`. | `124`/`125`: Hung / max-timeout.
