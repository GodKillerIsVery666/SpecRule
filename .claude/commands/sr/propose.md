---
description: "Create & validate specrule/changes/<id>/ (proposal, delta specs, design, micro-tasks)"
---

# /sr:propose

Load and strictly follow the `specrule-propose` skill. Scaffold `specrule/changes/<change-id>/`, author proposal.md, delta specs, design.md, and bite-sized TDD-ready tasks.md, run `specrule validate <change-id> --strict` and `specrule diff <change-id>`, and wait for user approval.

> Language Protocol: Keep CLI/slash commands (`/sr:*`, `specrule ...`) and spec parser keywords in English; use **Simplified Chinese (简体中文)** consistently for ALL user-facing output — including visible thinking/reasoning summaries (思考过程/推理摘要), dialogue, UI progress checklists / task steps (`Steps`/`Todo`), live status summaries, tool/command summaries, chat flow prompts, specs, proposals, designs, tasks, and review notes.

Arguments: $ARGUMENTS