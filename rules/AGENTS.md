# SpecRule Rules

This workspace uses **SpecRule** (Spec-Driven Governance × Disciplined Agentic Execution).

1. **Always check `specrule-using` first** for non-trivial features, bug fixes, or refactors.
2. **Language Protocol**: Read `specrule/config.yaml` → `language`. Execute skill engineering rules strictly in English internally, while conversing and authoring specs/proposals/designs/tasks in the configured language (`zh-CN`, `en`, or mirror user when `auto`).
3. **Single Source of Truth**: Keep all change plans under `specrule/changes/<change-id>/` and durable specs under `specrule/specs/`. Never create competing `docs/plans/` or `docs/superplans/` directories.
4. **Iron Laws**:
   - No production code before an agreed proposal/task and a failing test (`specrule-tdd`).
   - No bug fixes before root-cause investigation (`specrule-debug`).
   - No completion claims without fresh verification evidence recorded in `evidence.md` (`specrule verify <change-id>` / `specrule-verify`).
   - Run Two-Stage Review (Spec Compliance → Code Quality) before archiving (`specrule-review` → `specrule diff <change-id>` → `specrule-archive`).
