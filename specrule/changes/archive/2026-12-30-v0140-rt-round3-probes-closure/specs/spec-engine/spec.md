# Delta Spec: spec-engine

## ADDED Requirements

### Requirement: Single-Source Anchored Stray `.probes/` Production Guard
`isProductionSourcePath` in `src/core/review-planner/risk-rules.ts` MUST reuse `PROBE_FILE_REGEX` and `PROBE_RECEIPT_FILE` from `src/core/probe-runner/types.ts` (plus exact `.vitest.probe.config.mjs`) via `isStrayReservedProbeArtifactPath`, ONLY excluding direct children of `.probes/` outside source-root segments (`src`, `lib`, `libs`, `cmd`, `internal`). Any file inside `src/.probes/` (including `__sr_probe_evil.ts`, `__sr_probe_evil.rs`, `.probe-anything.ts`, `SrProbeAuth.ts`) or any non-probe source file inside root `.probes/` MUST remain a production file subject to review-tier escalation and guardrails.

#### Scenario [S1]: Keeps `src/.probes/__sr_probe_evil.*` and non-probe `.probes/*.ts` as production files while excluding canonical stray probe artifacts
- **WHEN** `isProductionSourcePath` evaluates `src/.probes/__sr_probe_evil.ts`, `src/.probes/__sr_probe_evil.rs`, `src/.probes/.probe-anything.ts`, `.probes/__sr_probe_evil.ts`, `.probes/receipt.json.ts`, `.probes/__sr_probe_stray.rs`, and `packages/app/.probes/__sr_probe_stray.rs`
- **THEN** all `src/.probes/*` and non-probe `.ts` variants return `true` (and escalate `computeReviewPlan` to `strict` when containing `eval`), while `.probes/__sr_probe_stray.rs`, `packages/app/.probes/__sr_probe_stray.rs`, `.probes/receipt.json`, and `specrule/changes/<id>/.probes/*` return `false`

### Requirement: Win32 Extended-Length and UNC Dotnet Path Normalization
`normalizeAbsPosix` and `extractDotnetScopedPrefixes` in `src/core/probe-runner/module-mismatch.ts` MUST strip Win32 `\\?\` / `\\?\UNC\` extended-length prefixes before path comparison and recognize backslash-rooted / UNC `.csproj` paths as absolute filesystem targets.

#### Scenario [S2]: Strips Win32 `\\?\` prefixes and rejects mismatched backslash-rooted/UNC `.csproj` targets
- **WHEN** `assertProbeDirMatchesConfiguredCommand` receives `dotnet test \\?\C:\repo\Other.Tests\Other.Tests.csproj` or `dotnet test \\server\share\Other.Tests\Other.Tests.csproj` against `Core.Tests`
- **THEN** cross-module mismatches throw `PROBE_INVALID` and matching `\\?\` paths under `projectRoot` pass cleanly

## Invariants
- `risk-rules.ts` 对游离 `.probes/` 的非生产豁免必须严格复用 `PROBE_FILE_REGEX` 终结符锚定契约，严禁在 `src`/`lib`/`libs`/`cmd`/`internal` 目录下豁免任何 `.probes/` 源码文件。
