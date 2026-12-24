# Delta Spec: spec-governance

## ADDED Requirements

### Requirement: Split-Aware Baseline Guardrail Conservation
`checkForbidGuardrails` MUST permit a baseline `specrule-forbid` / `specrule-require` rule from `HEAD` or change anchor to migrate cleanly into another real, valid living spec file (`specrule/specs/<cap>/spec.md`, non-symlink inside repository, containing at least one `### Requirement:`) when executed with the same `kind`, same regex pattern & normalized flags, and a monotonically equal-or-broader scope, while keeping `git ls-tree -c core.quotepath=false` for CJK capability names.

#### Scenario [S1]: Uncommitted lossless split preserves migrated guardrails without tamper false positive
- **WHEN** a living spec with `specrule-forbid` is split via `specrule sync --split` into a new domain without committing first and `checkForbidGuardrails` runs
- **THEN** the migrated rule is recognized as conserved & compiled from the new living spec, producing zero `FORBID_RULE_TAMPER` false positives (including CJK capability paths).

#### Scenario [S2]: Guardrail tamper bypass attempts fail closed
- **WHEN** a baseline guardrail is deleted, moved into a fenced code block, narrowed in scope, placed into a requirement-less shell spec, or linked via a symlinked `spec.md`
- **THEN** `checkForbidGuardrails` MUST reject the workspace with `FORBID_RULE_TAMPER` or `REQUIRE_RULE_TAMPER`.

### Requirement: Fail-Closed RiskGlobs Configuration Validation
`loadConfigSafe` MUST normalize flat `string[]` and deprecated single-key `{ strict: string[] }` forms of `workflow.riskGlobs` (emitting a deprecation warning for the object form) and MUST record `configErrors` for any malformed `riskGlobs` shape so `doctor`, `validateAll`, `computeReviewPlan`, `verify`, and `finish` fail closed instead of silently downgrading `strict` to `light`.

#### Scenario [S3]: Single-key strict object upgrades cleanly while malformed riskGlobs fail closed
- **WHEN** `specrule/config.yaml` defines `workflow.riskGlobs: { strict: ["packages/api/src/quota.mjs"] }`
- **THEN** `loadConfigSafe` normalizes it to `["packages/api/src/quota.mjs"]` with a deprecation warning and `computeReviewPlan` classifies touches to that file as `strict`.
- **AND WHEN** `workflow.riskGlobs` has unknown keys, non-array values, empty items, or NUL bytes
- **THEN** `loadConfigSafe` reports `configErrors`, `doctor` fails, `validateAll` emits `INVALID_CONFIG`, and `computeReviewPlan` throws `INVALID_CONFIG`.

### Requirement: Subdirectory Command Root Closure and Scoped L1 Probes Guard
`handoff`, `git-guard`, and `tools` MUST resolve the nearest Git-bounded SpecRule root via `resolveCommandProjectRoot()` (keeping `init` and `uninstall` bound to explicit cwd), and `git-guard` MUST block both `specrule/changes/<id>/.probes` and repository-root `.probes/` directories without false-positively blocking a root `.probes` file or nested package `.probes/` directories.

#### Scenario [S4]: Monorepo subdirectory root resolution and command allowlist guard
- **WHEN** `specrule handoff --json`, `specrule git-guard status --json`, or `specrule tools --json` runs inside a Monorepo subdirectory such as `packages/api`
- **THEN** each command resolves the repository root cleanly with valid JSON stdout, and every `src/commands/*.ts` entry outside the explicit `init`/`uninstall` allowlist invokes `resolveCommandProjectRoot`.

#### Scenario [S5]: Git guard blocks root and change probes directories with idempotent upgrade
- **WHEN** `git-guard` is installed on a repository with an existing POSIX `pre-commit` hook or an older managed block
- **THEN** staged files under `.probes/...` and `specrule/changes/<id>/.probes/...` are blocked, a plain `.probes` file or `packages/sub/.probes/x` is allowed, and the user's original `pre-commit` logic still runs.

### Requirement: High-Discoverability CLI Diagnostics and Stdin Split Plan
`doctor` `SPEC_BLOAT` advisories, `update --dry-run` text summaries, `protocol.ts` / `specrule-using/SKILL.md` quick references, and `sync --split` diagnostics MUST surface actionable commands directly while preserving strict repository-boundary path validation and supporting `--plan -` stdin input.

#### Scenario [S6]: Actionable SPEC_BLOAT, dry-run skipped file listing, and compact protocol quick-ref
- **WHEN** `doctor` detects `SPEC_BLOAT` or `update --dry-run` skips locally modified files
- **THEN** `doctor` prints `specrule sync --split-plan <cap>`, `update --dry-run` text lists exact `skippedModified` paths, and `renderManagedInstructionBody` + `skills/specrule-using/SKILL.md` expose `handoff`, `update --dry-run`, `git-guard install`, and `sync --split-plan` concisely.

#### Scenario [S7]: Split plan rejects out-of-repo temp paths with guidance and accepts stdin
- **WHEN** `specrule sync --split <cap> --plan <external-temp-file>` is invoked
- **THEN** it fails closed with actionable in-repo / `--plan -` guidance, while `--plan -` reads the split plan from stdin safely and `SPLIT_EMPTY_SOURCE` / `SPLIT_INVARIANT_MISSING` errors include concrete remediation steps.

#### Scenario [S8]: RED output classifier ignores camelCase property mentions like `.parseError` in code frames
- **WHEN** a failing RED test code frame contains `expect(compat.parseError).toBeNull()` alongside a real `AssertionError`
- **THEN** `classifyRedOutput` classifies it as `strong` instead of falsely rejecting it as `SyntaxError/ParseError`, while still rejecting genuine runtime `SyntaxError:` / `ParseError:` / `Unexpected token` failures.

### Invariant: No baseline guardrail migration or malformed `workflow.riskGlobs` configuration may ever silently weaken enforcement or downgrade a `strict` risk boundary to `light`, and no `--plan` path may escape the repository root.
