---
name: specrule-execute
description: >-
  Execute an approved SpecRule change using mechanically verified Module-Batched TDD
  ([S1]/[S2]-tagged tests -> `specrule verify --red` -> implement preserving RED blocks ->
  `specrule verify`), updating task checkboxes at module boundaries.
---

# SpecRule Execute (`v0.5.0`)

Implement `specrule/changes/<change-id>/tasks.md` via **Mechanically Verified Module-Batched TDD**.

> Follow the **Language Protocol** from `specrule-using`.

## Execution Loop (1–3 Module Groups)

For each unchecked module group (`- [ ]`) in `tasks.md`:

1. **RED + CLI Receipt (Once per Group)**:
   - Write ALL failing tests covering every `[S1]`/`[S2]` scenario and failure-class boundary for this group, tagging test declarations with `[S1]`/`[S2]` (or `@spec S1` on the comment line immediately above).
   - Run **`specrule verify <change-id> --red --test "<targeted test command>"`** once (`<=60s`) to record the tamper-evident RED receipt (verifying real assertion failure or missing new module, never syntax/TODO fakes).
2. **GREEN & REFACTOR (Preserve RED Blocks)**:
   - Batch-implement clean production code WITHOUT deleting, skipping (`.skip`), or weakening any RED-recorded test block (appending extra boundary tests is welcome).
   - Confirm targeted tests pass, check off `- [x]` in `tasks.md`, and run **`specrule verify <change-id>`** ONCE after all groups complete.
3. **Unexpected Failures**: Switch immediately to `specrule-debug` (root-cause evidence before patching).

## Completion Handoff

After `specrule verify <change-id>` passes (auto-checking RED→GREEN conservation, `[Sn]` scenario traceability, Diff-to-Test X-Ray, and living-spec contract integrity, and writing `.review-brief.md`), proceed directly into `specrule-review` (running `specrule probe <change-id>` if `strict`) and `specrule-archive`.
