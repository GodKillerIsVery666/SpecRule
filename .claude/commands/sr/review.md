---
description: "Run Two-Stage Review: Stage 1 Spec Compliance -> Stage 2 Code Quality"
---

# /sr:review

Load and strictly follow the `specrule-review` skill. Execute Stage 1 (Spec Compliance against proposal/design/delta specs and `specrule diff`) first, then Stage 2 (Code Quality, edge cases, security, tests), and log results in `evidence.md`.

> Language Protocol: Keep CLI/slash commands (`/sr:*`, `specrule ...`) and skill logic in English; conduct ALL dialogue and author specs, proposals, designs, tasks, reviews, and chat flow prompts in **Simplified Chinese (简体中文)**.

Arguments: $ARGUMENTS