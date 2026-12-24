# Delta Spec: spec-governance

## ADDED Requirements

### Requirement: Trusted Package-Manager Unwrap, Pytest/Cargo Workspace RED Specialization, and Bare-Source-File Execution Ban
`diagnoseTrustedBaseRedSpecialization` and `synthesizeBareTestFileRedTokens` MUST safely unwrap trusted `npm`/`pnpm`/`yarn`/`bun test` commands when in-repo non-symlink `package.json#scripts.test` is strictly `vitest run`, `jest`, or `node --test` (zero extra args or shell metacharacters); MUST allow read-only `pytest` output flags (`-q`/`--quiet`/`-v`/`--verbose`/`-s`/`-x`/`--no-header`/`--tb=<auto|long|short|line|native|no>`) in both base and scoped commands; and MUST support Cargo workspace `-p <pkg>` and `crates/<pkg>/tests/<stem>.rs` targets verified inside the repo without symlinks. When `--test` receives an unexpanded bare source/test file path, `specrule verify --red` MUST fail closed with `RED_RECEIPT_INVALID` (even with `--trust`), MUST NEVER emit a `Fix:` suggesting `--red --trust --test "<file>"`, and `skills/specrule-execute/SKILL.md` + `phase-brief.ts` MUST document `--test "<targeted test command>"`.

#### Scenario [S1]: Trusted npm test / pytest -q / Cargo workspace specialize without --trust while bare source files are hard-blocked
- **WHEN** a repo trusts `npm test` (backed by `"vitest run"`), `pytest -q`, or `cargo test -p globset` and runs targeted RED specialization, OR passes an unexpanded bare source file path (e.g. `src/app.py` or `tests/foo.py` with an unsupported base command) with or without `--trust`
- **THEN** valid `npm test` / `pytest -q` / Cargo workspace targets specialize safely with `shell: false`, while unexpanded bare source files are rejected with `RED_RECEIPT_INVALID` and zero `--trust` fix suggestions (never recorded as `weak` RED).

### Requirement: Cold-Start Toolchain Availability Probe in Init and Doctor
`specrule init` MUST check local availability before writing optional `ruff check .` or `cargo clippy --all-targets` into `specrule/config.yaml` (omitting missing binaries with a clear notice, and printing a read-only `.venv` hint without writing local venv paths into shared `config.yaml`), while keeping `detectProjectVerificationCommands(root)` backward-compatible; `specrule doctor` MUST inspect configured `verification.{test,lint,build}Command` executables via fixed read-only probes and emit a `warn` (`!`) status when a configured binary (including `cargo clippy`) is unavailable.

#### Scenario [S2]: Init omits missing optional linters with notices and doctor warns on missing configured binaries
- **WHEN** `init` runs on a repo whose optional linter binary (`ruff` or `cargo clippy`) is absent or whose Python `.venv` holds `pytest`, or `doctor` inspects a config referencing an unavailable executable
- **THEN** `init` skips the missing linter with a clear hint (and never writes `.venv` paths into `config.yaml`), and `doctor` reports a `warn` check identifying the missing binary rather than false-green health.

### Requirement: Monorepo Lazy Summary Fingerprinting and Per-Call Directory Prefix Memoization
`getChangeSummary` MUST skip `computeWorkspaceFingerprint` and `computeArtifactsFingerprint` when neither `evidence.md` nor a recorded review exists, `runNewCommand` MUST reuse `card.summary` without calling `getChangeSummary` twice, and `computeWorkspaceFingerprint` MUST memoize verified intermediate ancestor directories strictly in-memory per invocation (never caching leaf files, never persisting to disk, and always preserving symlink/outside-repo rejection bit-for-bit).

#### Scenario [S3]: Lazy summary avoids fingerprint scans on fresh changes and per-call directory memoization is bit-for-bit equivalent
- **WHEN** `getChangeSummary` runs on a fresh change without evidence/review, OR `computeWorkspaceFingerprint` hashes a workspace containing nested directories, symlinked files, and symlinked directories
- **THEN** fresh summaries avoid unnecessary workspace scans and memoized `computeWorkspaceFingerprint` produces bit-for-bit identical digests to unmemoized traversal while still blocking symlinked directories and external targets.

### Requirement: Unambiguous Capability Naming and Pure-Numeric Rejection
`sanitizeCapabilityName` MUST reject pure-numeric strings (`/^\d+$/`) with `INVALID_CAPABILITY_NAME` so models cannot accidentally create `specs/300/` or `specs/40/` from `-c <cap>`, and managed protocol templates MUST spell out `--capability <name>`.

#### Scenario [S4]: Pure-numeric capability names are rejected and protocol templates use --capability
- **WHEN** `sanitizeCapabilityName('300')` or `sanitizeCapabilityName('40')` is called, or `renderManagedInstructionBody` renders protocol instructions
- **THEN** pure-numeric names throw `INVALID_CAPABILITY_NAME` (while alphanumeric names like `v2` and CJK names stay valid), and managed instructions reference `--capability <name>` instead of `-c <cap>`.

### Requirement: Content-First C# Test Project Detection Excluding BenchmarkDotNet
`multimodule-advisor.ts` MUST prioritize `.csproj` content evidence over filename heuristics when classifying C# test projects and MUST exclude `BenchmarkDotNet` / non-test executable benchmark projects (e.g. `FluentValidation.Tests.Benchmarks.csproj`) so single-test-project solutions are not falsely downgraded to `manual-cmd`.

#### Scenario [S5]: BenchmarkDotNet .csproj is excluded from C# multi-project manual-cmd candidates
- **WHEN** a C# `.sln` workspace contains one real test project (`Microsoft.NET.Test.Sdk` + `xunit`) and one `*.Tests.Benchmarks.csproj` referencing `BenchmarkDotNet` without test packages
- **THEN** `detectMultiModuleManualProbeAdvice` does NOT treat the benchmark project as a test project and returns `detected: false`.

### Requirement: Opt-In Husky Support for L1 Git Guard
`specrule git-guard install` without `--husky` MUST keep its existing conservative skip behavior on Husky repositories; `specrule git-guard install --husky` MUST explicitly validate that `.husky` and `.husky/pre-commit` reside inside the repository without symlinks (supporting both Husky v8 shebang and Husky v9 shebangless hooks), idempotently install/update the managed guard block, surface `active` in `git-guard status`, and cleanly remove the block on `git-guard uninstall` without deleting existing user hook commands.

#### Scenario [S6]: Opt-in --husky installs, reports active status, blocks forbidden commits, rejects symlinks, and uninstalls cleanly
- **WHEN** a Husky v9 repo runs `git-guard install` (default), then `git-guard install --husky`, then `git-guard status`, then `git-guard uninstall`, OR when `.husky/pre-commit` is a symlink
- **THEN** default install skips safely, `--husky` installs idempotently preserving `npx lint-staged`, `status` reports `active`, `uninstall` removes only the managed block keeping user commands intact, and symlinked `.husky` or `.husky/pre-commit` is rejected fail-closed.

### Invariant: Unwrapping `npm test` or memoizing fingerprint directory prefixes MUST NEVER relax symlink/boundary containment or allow shell execution, and bare source files MUST NEVER be recorded as `weak` RED receipts even when `--trust` is passed.
