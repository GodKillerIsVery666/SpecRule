---
name: specrule-verify
description: >-
  Enforce Verification Before Completion by running `specrule verify <change-id>` (fresh
  test, lint, and build commands), automatically writing `.review-brief.md`, supporting
  1-command quick closure (`--close`), and bounded post-review fix re-binding (`--refresh-review`).
---

# SpecRule Verification Gate

## THE IRON LAW

```text
NO COMPLETION CLAIMS WITHOUT FRESH VERIFICATION EVIDENCE.
```

## Run Deterministic Verification

- **`quick` mode (1-step verify + light review + archive)**:
  ```bash
  specrule verify <change-id> --close --notes "<concise summary of fix & check>"
  ```
  - Runs all configured test/lint/build gates, records light Stage 2 review, archives `--skip-specs`, and emits the final 3-line Flow Banner.
  - **Exit code `4` (`QUICK_ESCALATION_REQUIRED`)**: Change touched a risk/forbidden path — CLI automatically upgraded `.specrule.yaml` to `mode: full` and wrote `.review-brief.md`. Author delta specs and complete the escalated review before archiving.
- **`full` mode**:
  ```bash
  specrule verify <change-id>
  ```
  - Runs Gate A (spec validation) + Gate B (test/lint/build with streaming hang detection & CPU liveness probing), writes a content-tree workspace fingerprint into `evidence.md`, **auto-writes `.review-brief.md`**, flags any `UNCOVERED_SPEC_REQUIREMENT` living-spec hints, and prints the next review tier + inline 3-line Flow Banner.
- **Post-review bounded `IMPORTANT` fix re-bind (non-`strict` only, max 1x)**:
  ```bash
  specrule verify <change-id> --refresh-review
  ```
  - CLI enforces all 6 hard rules: prior passing review, non-`strict` tier, `<=2` prod files & `<=40` prod lines changed since review, zero strict risk hits, zero deleted/shrunk tests, and fresh passing verification.

## Exit Codes

- `0`: All gates passed.
- `1`: Spec validation or command failed (or `--refresh-review` rejected).
- `3` (`VERIFY_COMMANDS_UNTRUSTED`): Ask the user to review `specrule/config.yaml` and run once with `--trust`.
- `4` (`QUICK_ESCALATION_REQUIRED`): `quick --close` hit high-risk/forbidden path and auto-upgraded to `full`.
- `124` (`HUNG: IDLE_TIMEOUT`): Zero output + zero CPU growth — switch immediately to `specrule-debug` (do NOT blindly retry).
- `125` (`MAX_TIMEOUT`): Exceeded explicit `--max-timeout` ceiling.
