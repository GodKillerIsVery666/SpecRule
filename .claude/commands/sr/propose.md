---
description: "Create & validate specrule/changes/<id>/ (proposal, delta specs, design, micro-tasks)"
---

# /sr:propose

Load and strictly follow the `specrule-propose` skill. Scaffold `specrule/changes/<change-id>/`, author proposal.md, delta specs, design.md, and bite-sized TDD-ready tasks.md, run `specrule validate <change-id> --strict` and `specrule diff <change-id>`, and wait for user approval.

> Language Protocol: Keep CLI/slash commands (`/sr:*`, `specrule ...`) and skill logic in English; conduct ALL dialogue and author specs, proposals, designs, tasks, reviews, and chat flow prompts in **Simplified Chinese (简体中文)**.

Arguments: $ARGUMENTS