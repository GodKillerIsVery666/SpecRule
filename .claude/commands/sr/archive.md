---
description: "Preview diff, merge delta specs into specrule/specs/, archive change, and finish branch"
---

# /sr:archive

Load and strictly follow the `specrule-archive` skill. Confirm verification & review gates passed, run `specrule diff <change-id>` and `specrule archive <change-id> --dry-run`, archive & merge delta specs, and guide clean branch/worktree completion.

> Language Protocol: Keep CLI/slash commands (`/sr:*`, `specrule ...`), spec parser keywords, and internal thinking/reasoning in English by default (unless the user explicitly asks to switch thinking to Chinese); use **Simplified Chinese (简体中文)** consistently for ALL user-facing output — dialogue, UI progress checklists / task steps (`Steps`/`Todo`), live status summaries, tool/command summaries, chat flow prompts, specs, proposals, designs, tasks, and review notes.

Arguments: $ARGUMENTS