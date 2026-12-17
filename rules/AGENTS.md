# SpecRule Rules

This workspace uses **SpecRule** (Spec-Driven Governance × Disciplined Agentic Execution).

1. **Always check `specrule phase [change-id] --brief` (or `specrule-using`) first** for non-trivial features, bug fixes, or refactors.
2. **Language & Command Protocol**: Keep CLI/slash commands (`/sr:*`, `specrule ...`) and internal skill logic in English, while conversing and authoring specs/proposals/designs/tasks/reviews in the configured language (`specrule/config.yaml` → `language`, e.g., `zh-CN` for easy human reading).
3. **Chat-UI Auto Flow Prompting**: When `workflow.autoPromptFlow` is enabled in `specrule/config.yaml`, run `specrule status <change-id> --banner` at phase boundaries (or mirror its exact 3-line banner) to guide the user with natural-language + English command options.
4. **Single Source of Truth**: Keep all change plans under `specrule/changes/<change-id>/` and durable specs under `specrule/specs/`. Never create competing `docs/plans/`, `docs/superplans/`, or `openspec/changes/` directories.
5. **Iron Laws**:
   - No production code before an agreed proposal/task and a failing test (`specrule-tdd`).
   - No bug fixes before root-cause investigation (`specrule-debug`).
   - No completion claims without fresh fingerprint-verified evidence recorded in `evidence.md` via `specrule verify <change-id>`.
   - Run CLI-Tiered Two-Stage Review: call `specrule review <change-id> --plan --brief` first to compute tier (`light` / `standard` / `strict`), untracked file scope, and bounded brief, execute Stage 1 before Stage 2 (`quick` mode uses light Stage 2 via `--tier light --no-stage1 --stage2 pass --notes "..."`), record verdicts (and any non-blocking `--defer "<item>"`) via `specrule review <change-id> ...`, then sync/archive (`specrule diff` → `specrule sync` / `specrule archive`).
