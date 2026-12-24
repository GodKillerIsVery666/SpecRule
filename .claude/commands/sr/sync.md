---
description: "Sync verified Delta Specs into specrule/specs/ mid-flight without archiving"
---

# /sr:sync

Run `specrule diff <change-id>` and `specrule sync <change-id>` to merge stable Delta Specs into `specrule/specs/` while keeping the active change open for continued implementation. Always present the updated Chat-UI flow banner and next-step options afterward.

> Language Protocol: Keep CLI/slash commands (`/sr:*`, `specrule ...`), spec parser keywords, and internal thinking/reasoning in English by default (unless the user explicitly asks to switch thinking to Chinese); use **Simplified Chinese (简体中文)** consistently for ALL user-facing output — dialogue, UI progress checklists / task steps (`Steps`/`Todo`), live status summaries, tool/command summaries, chat flow prompts, specs, proposals, designs, tasks, and review notes.

Arguments: $ARGUMENTS