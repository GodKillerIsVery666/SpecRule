# Delta Spec: probe-runners

## ADDED Requirements

### Requirement: Cargo Workspace Single-Source Deduplication and Full Exclude Globs
`src/core/probe-runner/cargo-workspace-advisor.ts` MUST reuse `src/core/red-receipt/cargo-workspace.ts` as the single source of truth for TOML parsing, dotted `package.name` / `workspace.*` detection, and member enumeration. `matchCargoExcludePattern` MUST support `**` (cross-segment) and `?` (single non-slash char) in linear time without backtracking, and virtual-workspace advice MUST clarify native `// specrule-probe-dir` zero-config support alongside optional manual-cmd setup.

#### Scenario [S1]: Deduplicated virtual-workspace detection honors `**` and `?` excludes and dotted root package
- **WHEN** `Cargo.toml` defines `exclude = ["crates/exp/**", "crates/tmp?"]` or dotted `package.name = "root-pkg"`
- **THEN** both `listSafeCargoWorkspaceMembers` and `detectMultiModuleManualProbeAdvice` exclude `crates/exp/nested` and `crates/tmp1`, retain `crates/tmp12` and `crates/ok`, and dotted root `package.name` is NOT misclassified as a virtual workspace

### Requirement: Multi-Module Scope Mismatch Guard Precision
`assertProbeDirMatchesConfiguredCommand` in `src/core/probe-runner/module-mismatch.ts` MUST reject POSIX absolute `.csproj` mismatches, avoid letting optional `-tl`/`--tl`/`--terminal-logger` flags swallow positional `.csproj` targets, recognize plural Gradle `*Tests` tasks (`:app:allTests`), and stop Maven `:artifact` segment matching once entering `src`/`test`/`tests`/`java`/`kotlin`/`main`.

#### Scenario [S2]: Rejects POSIX `.csproj`, `--tl` flag swallow, Gradle `*Tests`, and Maven `src/test/java` package decoys
- **WHEN** configured `probeCommand` targets another module via `/abs/repo/Other.Tests/Other.Tests.csproj`, `dotnet test --tl Other.Tests/Other.Tests.csproj`, `./gradlew :service-a:allTests`, or `mvn -pl :service-b test` against `service-a/src/test/java/service-b`
- **THEN** `assertProbeDirMatchesConfiguredCommand` throws `PROBE_INVALID` on every cross-module mismatch and accepts matching targets cleanly

### Requirement: Rust Native Probe Fail-Closed Binary, Incompatible Filter Fallback, and Stream-Safe Verification
`planRustProbeRunner` MUST fail closed with `PROBE_RUNNER_REQUIRED` when no out-of-repo system `cargo` binary exists on `PATH`, and MUST NOT select a configured same-crate `probeCommand` carrying incompatible target filters (`--lib`, `--bins`, `--bin`, `--doc`, `--examples`, `--example`, `--benches`, `--bench`, `--test <other>`, or `--exclude <pkg>`), falling back cleanly to native `cargo test [-p <pkg>] --test <stem>`. `execCommandWithTimeout` and `verifyCargoProbeExecution` MUST preserve head+tail on large output and verify probe execution accurately from separated `stderr` + `stdout` even when OS pipe chunks interleave out of order, while remaining spoof-proof and zero-test-proof.

#### Scenario [S3]: Enforces cargo fail-closed, incompatible filter fallback, and pipe-interleaving-safe verification
- **WHEN** `PATH` has no system `cargo`, or same-crate `probeCommand` contains `--lib`/`--doc`/`--test other`/`--exclude <pkg>`, or `stdout` flushes before `stderr` in `verifyCargoProbeExecution`
- **THEN** missing `cargo` throws `PROBE_RUNNER_REQUIRED`, incompatible `probeCommand` falls back to native `--test <stem>`, interleaved legitimate output passes with separated `stderr`/`stdout`, and spoofed or 0-test outputs fail closed

### Requirement: Symmetric Attached `-p<pkg>` and `-p=<pkg>` Rust RED Specialization
`specializeRustRed` in `src/core/red-receipt/driver-specializers.ts` MUST parse `-p <pkg>`, `--package <pkg>`, `--package=<pkg>`, `-p=<pkg>`, and `-p<pkg>` identically across both `baseTokens` and `appended` arguments with identical workspace containment and conflict checks.

#### Scenario [S4]: Accepts valid attached `-p<pkg>`/`-p=<pkg>` and rejects invalid or conflicting packages
- **WHEN** `specializeRustRed` receives `-p<pkg>` or `-p=<pkg>` in `baseTokens` or `appended`
- **THEN** valid workspace members match cleanly while unknown, malformed, or conflicting package filters are rejected

## Invariants
- `matchCargoExcludePattern` 与 `assertProbeDirMatchesConfiguredCommand` 必须保持线性时间无回溯且 fail-closed，不得因参数变体放行跨模块或被排除 crate。
- `verifyCargoProbeExecution` 仅以 `stderr` 中的 `Running tests/<stem>.rs (...)` 为执行权威，严禁被 `stdout` 伪造或 `0 passed` 旁路。
