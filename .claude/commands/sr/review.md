---
description: "Run Two-Stage Review: Stage 1 Spec Compliance -> Stage 2 Code Quality"
---

# /sr:review

Load and strictly follow the `specrule-review` skill. Execute Stage 1 (Spec Compliance against proposal/design/delta specs and `specrule diff`) first, then Stage 2 (Code Quality, edge cases, security, tests), and log results in `evidence.md`.

> Language Protocol: Keep CLI/slash commands (`/sr:*`, `specrule ...`) and spec parser keywords in English; use **Simplified Chinese (简体中文)** consistently for ALL user-facing output — including visible thinking/reasoning summaries (思考过程/推理摘要), dialogue, UI progress checklists / task steps (`Steps`/`Todo`), live status summaries, tool/command summaries, chat flow prompts, specs, proposals, designs, tasks, and review notes.

Arguments: $ARGUMENTS