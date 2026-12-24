---
description: "Implement approved tasks.md using strict TDD, optional worktree, and evidence logging"
---

# /sr:execute

Load and strictly follow `specrule-execute` and `specrule-tdd`. Implement tasks in `specrule/changes/<change-id>/tasks.md` with RED -> GREEN -> REFACTOR discipline, checking off tasks only after fresh verification passes and logging progress in `evidence.md`.

> Language Protocol: Keep CLI/slash commands (`/sr:*`, `specrule ...`), spec parser keywords, and internal thinking/reasoning in English by default (unless the user explicitly asks to switch thinking to Chinese); use **Simplified Chinese (简体中文)** consistently for ALL user-facing output — dialogue, UI progress checklists / task steps (`Steps`/`Todo`), live status summaries, tool/command summaries, chat flow prompts, specs, proposals, designs, tasks, and review notes.

Arguments: $ARGUMENTS