# Delta Spec: spec-engine

## ADDED Requirements

### Requirement: Reserved-Only `.probes/` Non-Production Filtering
`NON_PRODUCTION_PATTERNS` in `src/core/review-planner/risk-rules.ts` MUST only exclude SpecRule's reserved probe artifact filenames inside `.probes/` (e.g. `__sr_probe*`, `test_sr_probe_*`, `sr_probe_*_test.*`, `SrProbe*Test*.*`, `receipt.json`, `.probe-*`, `.vitest.probe.config.mjs`) while `specrule/changes/<id>/.probes/` remains excluded via `specrule/`. Arbitrary source files placed inside `src/.probes/` MUST remain production files subject to review-tier escalation and guardrails.

#### Scenario [S1]: Blocks `src/.probes/helper.ts` bypass while excluding reserved probe artifacts
- **WHEN** an arbitrary source file `src/.probes/helper.ts` containing `eval(userInput)` is added alongside a reserved stray probe `.probes/__sr_probe_stray.rs`
- **THEN** `isProductionSourcePath('src/.probes/helper.ts')` is `true` and `computeReviewPlan` escalates to `strict`, while `.probes/__sr_probe_stray.rs` remains non-production

### Requirement: Fenced-Safe Placeholder Detection and Phase Precedence
`getChangeSummary` / `inferPhaseAndNextStep` in `src/core/change-manager/lifecycle.ts` MUST mask Markdown fenced code blocks (`maskMarkdownFencedCodeBlocks`) before checking placeholder markers and MUST only keep a `full --no-tasks` change in `propose` when `evidenceStatus === 'missing' && !hasRedReceipt`.

#### Scenario [S2]: Ignores placeholder markers inside fenced code blocks and never regresses recorded RED/evidence
- **WHEN** a `full --no-tasks` delta spec cites template placeholder markers inside a fenced code block, or already has a `.red-receipt.json`
- **THEN** `getChangeSummary` does NOT trap the change in `propose`

### Requirement: Gradle Plural `*Tests` Guard Parity and Legacy Alias Hygiene
`inspectConfiguredJvmCommand` in `src/core/probe-runner/jvm-cmd-inspect.ts` MUST recognize plural Gradle `*Tests` tasks (`:service-a:allTests`) identically to `module-mismatch.ts` so `-q`, `-m`, and `-x`/`--exclude-task` are blocked consistently. `doctor-spec-index.ts` MUST bound `existingAliases` before checking drift and prune foreign-extension legacy prose aliases during safe repair without dropping same-language renamed aliases.

#### Scenario [S3]: Enforces Gradle plural `*Tests` flags in `inspectConfiguredJvmCommand` and prunes foreign-extension legacy aliases
- **WHEN** `inspectConfiguredJvmCommand` inspects `./gradlew :service-a:allTests` with `-m`, `-q`, or `-x :service-a:allTests`, or `repairSpecIndexSafely` repairs an index containing `src/FakeController.java` alongside live `.ts` paths
- **THEN** `isGradleTest` and the corresponding violation flags are `true`, and foreign-extension legacy aliases are pruned while same-language aliases are retained

## Invariants
- 严禁因 `.probes/` 目录名豁免任意非 SpecRule 保留命名的生产源码文件（防止绕过 `plan-engine`、`spec-guardrails` 与 `.review-brief.md`）。
- `jvm-cmd-inspect.ts` 与 `module-mismatch.ts` 对 Gradle 测试任务的识别模式必须保持单复数完全一致。
