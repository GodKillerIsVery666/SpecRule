# Changelog

All notable changes to **SpecRule** are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.9.0] - 2026-12-22

### Added & Closed (8-Language Driver Closure, Real-Device Gemini Promotion, Production & E2E Test Speedup, Public 3-Arm Brownfield Benchmark)
- **Complete Table-Driven 8-Language `LanguageDriver` RED Specialization & Structured Diagnostics (`src/core/red-receipt/language-drivers.ts`, `driver-specializers.ts`, `compiled-specializers.ts`, `command-policy.ts`, `src/commands/verify.ts`, `tests/v090-language-drivers-closure.test.ts`, `tests/v090-drivers-blind-audit.test.ts`, `tests/v090-compiled-live-red.test.ts`)**:
  - Wired all 8 `LanguageDriver` entries (`js`, `python`, `go`, `rust`, `java`, `kotlin`, `csharp`, `cpp`) into table-driven trusted-base RED specialization, replacing 300+ lines of hardcoded `if` chains and adding live `dotnet test --filter`, `mvn test -Dtest=`, `gradle [sub:]test --tests` (auto-distinguishing Kotlin `.kts` workspaces), and `ctest -R` support.
  - Added `diagnoseTrustedBaseRedSpecialization()` with structured `{ matched, driverId, reasonCode, reason }` diagnostics safely redacted for non-TTY output (stripping ANSI `\x1b`, C1 `\x9b`, and shell metacharacters).
  - Fixed real-world compiled build-artifact leakage discovered on live 3-OS CI (`src/core/review-planner.ts`, `src/core/red-receipt/types.ts`): `isTestSourcePath()` and `SKIP_DIRS` now exclude `.csproj`/`.fsproj`/`.vbproj`/`.sln`/`CMakeLists.txt`/`pom.xml`/`build.gradle*`/`Cargo.toml`, `obj/`, `bin/(Debug|Release)/`, `target/`, and `__pycache__/` so passing `dotnet test tests/Foo/Foo.csproj --filter ...` never misclassifies the `.csproj` XML manifest as a 0-assertion test file.
  - Hardened all 10 P1/P2 findings from independent blind adversarial audit (`Probe Hash 52d810604275bd3d`, 4/4 PASS / 12/12 assertions): repo-escape symlink resolution, dotnet `/p:`/`/settings:` slash switches, ctest `-S`/`--test-dir` dash smuggling, Maven `-P test deploy` / Gradle `:notatest`, `Outer$InnerTest` `$` handling, dead Kotlin driver wiring, and `-` filter smuggling.
  - **Live 3-OS CI Verified (`Run 51008605508`)**: `tests/v090-compiled-live-red.test.ts` executed real `ctest -R` and real `dotnet test --filter` RED→GREEN closures across Ubuntu 20/22, Windows 20/22, and macOS 20 (explicit `it.skipIf` on hosts lacking SDKs; `mvn`/`gradle` honestly kept `stub-unit-verified`).
- **Real-Device Adapter Verification & Honest `gemini` Promotion (`src/adapters/registry.ts`, `docs/verification/adapter-verification-v090.md`, `tests/adapters.test.ts`, `README.md`, `README_en.md`, `ARCHITECTURE.md`)**:
  - Verified `gemini` CLI (`0.65.0`) end-to-end on real host (`init` → `10/10 [Enabled]` skills discovered → `doctor` → `update` → `uninstall` preserving user rules) and promoted `gemini` to `maturity: 'verified'` (**5 `verified` core** [`claude`, `codex`, `antigravity`, `gemini`, `universal`] + **19 `experimental / community`**).
  - Recorded honest non-promotion for `dsh` (`0.3.0-rc.4`, headless `UNKNOWN_MODEL` failure) and uninstalled clients (`cursor`, `trae`, `windsurf`) with explicit regression guards in `tests/adapters.test.ts` preventing unverified status drift.
- **Genuine Production Hot-Path & Test Suite Speedup — Zero Dropped Tests or Weakened Assertions (`src/cli.ts`, `src/core/git-commits.ts`, `src/core/git-commits-anchor.ts`, `src/core/review-planner.ts`, `src/core/spec-index.ts`, `src/core/change-manager/review-refresh.ts`, `src/commands/verify.ts`, `vitest.config.ts`, `tests/helpers/fast-git.ts`)**:
  - Lazy-loaded all 23 CLI command modules via dynamic `import()` (`--version` cold-start `-47%`), merged `resolveGitProjectContext()` into a single `git rev-parse ... HEAD^{commit} HEAD^{tree}` spawn, deduplicated `HEAD` anchor checks in `checkForbidGuardrails()` (`-61%`), eliminated duplicate git diff walks in `buildReviewBrief()`, and added read-only fail-fast `--refresh-review` pre-flight (`dryRun: true`) before running project tests.
  - Added per-worker deep-copied Git/init template helper (`tests/helpers/fast-git.ts`), `HeavyFirstSequencer` (LPT scheduling), and async isolated concurrency on the 5 heaviest CLI E2E suites (without deleting any test or weakening any assertion; 51 suites / 277 tests). Local Windows wall-clock dropped from `180.5s` (48 suites) → `115.8s–124.8s` (51 suites, 275 passed + 2 explicit toolchain skips), and Ubuntu 20 full CI job runs in `80.0s` (Vitest `<60s`).
- **Public Reproducible 3-Repo × 3-Round Brownfield 3-Arm Benchmark (`benchmarks/brownfield-v090/`)**:
  - Published locked multi-language fixtures (`repo1-ts-ledger` JS, `repo2-py-auth` Python, `repo3-rs-quota` Rust), cumulative hidden oracle suites (`R0..R3`), one-command isolated runner (`run-benchmark.mjs`), deterministic 6-metric evaluator (`eval.mjs`), sanitized raw logs (`results/runs.jsonl`, `results/summary.json`), failure cases, and honest Threats to Validity (`README.md`).
  - **27-Run Snapshot (`deepseek-v4.1-flash`, 180s/round cap)**: All 3 arms achieved `9/9 (100%)` cumulative oracle pass (`0` false-greens); `specrule` recorded `9/9` verified RED receipts, intercepted `6/21 (28.6%)` compliance/trust/probe defects (`RED_RECEIPT_INVALID`, `VERIFY_COMMANDS_UNTRUSTED`, `PROBE_EVIDENCE_REQUIRED`), and maintained `0/9` tracked `--local` leaks — while transparently documenting its `+75%` avg latency overhead (`135.4s` vs `76.0–77.2s`) and `3` budget timeouts on `STRICT` auth / Rust compile rounds under the `180s` cap.

### Known Limits (Transparent Disclosure)
- **Compiled Auto-Probe (`manual-cmd`)**: While all 8 languages now support trusted-base RED specialization, zero-config auto-probe execution remains `native` for JS/TS, Python, Go, and Rust, and `manual-cmd` (explicit `--cmd` / `probeCommand` + `probeTargetDir`) for Java, Kotlin, C#, and C/C++.
- **Unverified Toolchains & Adapters**: `mvn` and `gradle` RED specialization are covered by unit/blind-audit stubs (`stub-unit-verified`), not live Maven/Gradle CI builds; 19 community adapters (including `cursor`, `trae`, `windsurf`, `dsh`) remain explicitly marked `experimental / community` until verified on real devices.
- **Brownfield Benchmark Limits**: Single-model (`deepseek-v4.1-flash`), `N=1` per cell, well-specified 1-file tasks (ceiling effect on pass rate); timed-out runs under the `180s` cap omit final CLI token summaries.

## [0.8.1] - 2026-12-22

### Fixed (Cross-Platform Parent-Dir Alias Safety, 3-OS Release Gate & Plugin Manifest Version Lock)
- **Windows 8.3 Short-Path & macOS `/var` Worktree Symlink Detection (`src/core/worktree-manager/ownership.ts`, `tests/v080-stability-blind-audit.test.ts`)**:
  - Updated `isLexicallyInsideDir()` to canonicalize the parent directory (`path.dirname`) without dereferencing the leaf symlink target, ensuring local sibling worktree paths recorded through Windows 8.3 short paths (`RUNNER~1`) or macOS `/var` → `/private/var` aliases are still recognized as local paths so downstream cleanup explicitly catches and blocks local symlink hijacking.
  - Added a cross-platform parent-dir symlink/junction alias regression test so this failure mode is deterministically caught locally on all operating systems.
- **3-OS Cross-Platform Release Gate (`.github/workflows/release.yml`)**:
  - Added a mandatory `verify` matrix job (`ubuntu-latest`, `macos-latest`, `windows-latest` × Node 22) running `typecheck`, `lint:size`, `build`, `npm test`, `specrule doctor`, and `specrule validate --all`, and gated `publish` on `needs: verify` so no Release or npm package can ever ship when any OS fails.
- **Claude Plugin Manifest Version Lock (`.claude-plugin/plugin.json`, `.claude-plugin/marketplace.json`, `tests/docs-consistency.test.ts`)**:
  - Synced `.claude-plugin/plugin.json` and `.claude-plugin/marketplace.json` from stale `0.6.4` to `0.8.1`, and added automated assertions in `tests/docs-consistency.test.ts` locking plugin manifest versions and 3-OS `release.yml` gates against future drift.

## [0.8.0] - 2026-12-22

### Architecture & Governance (Zero-Drift Core Modularization, Table-Driven 8-Language Drivers & CI Line-Count Guard)
- **Zero-Drift Modular Decomposition of Core Monoliths (`src/core/red-receipt/`, `src/core/probe-runner/`, `src/core/worktree-manager/`, `src/core/change-manager/`, `src/core/traceability/`, `src/core/git-commits-anchor.ts`)**:
  - Decomposed the 5 core monoliths (over 13,500 lines combined) into **41 cohesive, single-responsibility submodules** (every modular file `<= 744` lines, well under the 800-line ceiling) behind 5 thin, 100% backward-compatible re-export facades (`<= 53` lines each), eliminating monolithic coupling with zero breaking API changes.
  - Introduced a pure-TypeScript, zero-native/WASM table-driven 8-language driver registry (`src/core/red-receipt/language-drivers.ts`) covering `cpp`, `csharp`, `go`, `java`, `js`, `kotlin`, `python`, and `rust`, including dotfile extension normalization (`.eslintrc.js` vs `dir/.py`).
  - Split `src/core/red-receipt/helper-strip.ts` and `src/core/git-commits-anchor.ts` for clean separation of additive helper lexical sanitization and Git baseline anchor/reanchor policies.
- **CI Single-File Line-Count Ratchet Guard (`scripts/check-file-size.mjs`, `package.json#scripts.lint:size`, `.github/workflows/ci.yml`)**:
  - Added an automated CI gate (`npm run lint:size`) enforcing a hard `<= 800`-line ceiling on all modular and new source files alongside strict non-increasing ratchet ceilings for remaining legacy files (validated with `fileURLToPath` + `realpathSync.native` for spaced paths and strict `RangeError` / positive-integer CLI validation).

### Added & Fixed (Cross-Machine Resilience, Non-`src/` Polyglot Detection, Rust Multiline Diff Precision, Low-Friction DX & Honest Adapter Labeling)
- **Cross-Machine Baseline Graceful Degradation & Safe Foreign Worktree Fallback (`src/core/git-commits-anchor.ts`, `src/core/worktree-manager/ownership.ts`)**:
  - Updated `resolveVerifiedBaselineDiffRange()` (aliased as `resolveChangeBaselineDiffRange()`) so genuine cross-machine checkouts lacking local `refs/specrule/anchors/<id>` gracefully degrade (`degradedCrossMachine: true`) via reachable non-HEAD `baseTree` or strict-ancestor `merge-base` prioritizing default branches (`origin/HEAD`, `origin/main`, `origin/master`, `main`, `master`) before non-same-named `@{upstream}`, including when both `baseSha` and `baseTree` are unreachable after remote amend/rebase.
  - Strictly preserved fail-closed `BASELINE_TAMPERED` protection whenever a local anchor ref exists and drifts, or whenever a `baseTree === HEAD^{tree}` whitewash is attempted (with or without `baseSha`).
  - Added atomic `reanchorChangeBaseline()` with control-character rejection, pre-validation and pre-serialization of `.specrule.yaml` before touching Git refs, and automatic ref rollback on disk write failure.
  - Hardened `resolveMetaWorktreePath()` so foreign-OS absolute paths, UNC shares (`\\server\share` & `//server/share` without triggering remote SMB I/O), and drive-relative paths (`D:foo`) safely degrade to `null` or ONLY a verified, non-symlink, Git-registered linked worktree under `<repo>-worktrees/<basename>`.
- **Non-`src/` Project Language Auto-Detection (`src/core/probe-runner/static-audit.ts`)**:
  - Expanded `detectProjectProbeLang()` beyond `src/` to scan Go (`cmd/`, `pkg/`, `internal/`), Unity/C# (`Assets/Scripts/`), `lib/`, `app/`, `packages/`, and repository-root packages, skipping `*.config.[cm]?[jt]s` tool configs and multi-language test files (`*_test.*`, `*.test.*`, `*Tests.cs`, `*Test.java`, `*Test.cpp`), while enforcing per-segment `lstatSync` + `realpathSync.native` containment checks on preferred scan roots to block symlink/junction escapes.
- **Rust Multiline Incremental Diff Precision & Deep PEP 420 Python Namespace Support (`src/core/traceability/diff-audit.ts`, `src/core/traceability/test-counter.ts`)**:
  - Added character-interval-merged `extractLinesWithRustAssertionContext()` so partial-line edits inside multi-line `assert!(...)`, `assert_eq!(...)`, `assert_ne!(...)`, `debug_assert*!(...)`, and `#[should_panic(...)]` expand cleanly ONLY when condition/comparison arguments change (never re-counting message-only edits or leaking untouched adjacent statements on boundary lines), while filtering negated positive forms (`!r.is_err()`, `false == r.is_err()`, `ok && !r.is_err()`, `r.is_err() != true`, `!!r.is_ok()`) and bare `if r.is_err()`.
  - Fixed `stripCommentsAndStringBodies()` for Rust native multiline standard `"..."` strings so quoted text never leaks fake `.unwrap_err()` assertions, and verified nested multi-level PEP 420 Python `unittest` dotted targets (`tests.unit.auth.test_guard`) while keeping non-test namespaces fail-closed.
- **Low-Friction Daily DX Without Weakening RED Conservation (`src/core/red-receipt/helper-strip.ts`, `src/core/red-receipt/skeleton-guard.ts`)**:
  - Added lexically-aware tolerance for benign top-level JS/TS `const fn = (...) => ...` helpers (both block and concise expression forms, including literal semicolons, multiline templates, and string-literal TS return types) while blocking ternary IIFEs, comma multi-declarators, unterminated-string top-level swallowing, compound/increment/decrement/destructuring/`delete` writes to protected symbols, and unsafe hooks.
  - Added literal-argument-only allowlisting for pure Python helper decorators (`@staticmethod`, `@classmethod`, `@property`, `@(functools.)?(lru_cache|cache)`, `@(typing.)?overload`, `@(dataclasses.)?dataclass`) and pure-data `@dataclass` helper classes (incl. multiline docstrings), while blocking walrus `:=` / callable default-arg / class-body side-effect bypasses and test-mutating decorators (`@pytest.fixture`, `@unittest.skip`, `@patch`), and fixed `collapseMultilineImports()` so adjacent Python `import X` + `from Y import Z` lines are never fused into fake JS multiline imports when GREEN inserts new imports.
- **Transparent Adapter Maturity Signaling (`src/commands/tools.ts`, `README.md`, `README_en.md`)**:
  - Added `experimental: boolean` (`tool.maturity !== 'verified'`) to `specrule tools --json` while preserving `maturity: 'verified' | 'community'` backward compatibility, and aligned CLI output and bilingual READMEs around the honest **4 `verified` core (`claude`, `codex`, `antigravity`, `universal`) + 20 `experimental / community`** split.

### Docs, Testing & Verification Hygiene
- **Documentation Sync & Drift Guard (`SECURITY.md`, `ARCHITECTURE.md`, `CONTRIBUTING.md`, `tests/docs-consistency.test.ts`, `src/cli.ts`)**:
  - Updated `SECURITY.md` supported line to `0.8.x`, refreshed `ARCHITECTURE.md` to match the real 24 adapters, 23 CLI subcommands, 41 modularized `<=800`-line submodules, and `scripts/check-file-size.mjs`, added `npm run lint:size` / `npm run test:fast` guidance to `CONTRIBUTING.md`, tiered `specrule --help` into Daily Core (5) vs Advanced Governance/Ops, and added `tests/docs-consistency.test.ts` to prevent future doc-number drift.
- **Fast/Git Test Split & Timeout Stability (`vitest.config.ts`, `package.json`)**:
  - Added `npm run test:fast` (pure unit/parser/lexer/adapter/docs suites, ~10s) and complementary `npm run test:git` (heavy Git/Worktree E2E suites) while keeping `npm test` full-coverage, and raised `vitest.config.ts` `testTimeout` to `180000ms` to eliminate cold-start/high-concurrency flakes on real Git worktree tests.
- **Audit Traceability & Known Limits**:
  - Independently blind-audited in two phases (`refactor-v080-modular-architecture` Probe Hash `d6f207571fcd4fff`, 4/4 PASS; `harden-v080-stability-and-dx` Probe Hash `ec7b5098ed3c639a`, 4/4 PASS after fixing 5 P0 / 6 P1 / 3 P2 findings) plus 12-arm cross-model Latin-square verification (12/12 archived across DeepSeek v4.1 Flash, MiMo v2.6 Flash, MiniMax m3.1 Flash, and SenseNova 6.9 Flash — validating workflow robustness on those 4 Flash models rather than claiming universal guarantees across all LLM families).
  - *Known Limits*: Cross-machine `merge-base` fallback when both `baseSha` and `baseTree` are unreachable is a documented verifiability degradation (flagged via `degradedCrossMachine: true`) rather than cryptographic equivalence to a local `refs/specrule/anchors/<id>` ref; pre-`1.0` internal module layouts under `src/core/*/` are not semver-frozen.

## [0.7.4] - 2026-12-22

### Security & Fixed (Multi-Language Blind Probe Isolation & Discoverable Promote Naming, Python RED Scope Precision, Non-Deadlocking Pre-Review Waiver Refresh & PreToolUse Read-Only Store + Segmented Shell Guards)
- **Multi-Language Blind Probe Isolation & Discoverable `--promote` Naming (`src/core/probe-runner.ts`)**:
  - Replaced JS-only `FORBIDDEN_TESTS_IMPORT_REGEX` with offset-aligned comment/string-masked `hasForbiddenTestsImport()` covering Python (`from/import tests`, `from . import tests`, semicolon/compound statements, backslash continuations, `importlib.import_module`/`import_module`/`__import__`/`runpy`/`sys.path.insert|append|extend` with balanced paren parsing, `sys.path +=`, and `open("tests/...")`), JS/TS (static `from`, multiline `from`, side-effect `import '...'`, `require`, `require.resolve`, dynamic `import()`, `vi.mock`/`jest.mock` with `path.posix.normalize` traversal collapse), Go, and C/C++ while eliminating string-literal false positives.
  - Scoped `probeReferencesProdCode()` strictly by file language and string-masked source so Python `import unittest\nfrom ...`, stdlib-only `import os.path`, Python docstrings, and JS string literals can never spoof production imports, while allowing legitimate JS side-effect prod imports (`import '../../../../src/...'`), relative `./` imports, and Python relative package imports (`from . import mod`).
  - Fixed `promoteChangeProbes()` to generate language-idiomatic discoverable filenames: Python `tests/test_probe_<snake_id>_<snake_suffix>.py` (valid module identifier matching `unittest discover -p "test_*.py"` and `pytest`, handling both `__sr_probe_*.py` and `test_sr_probe_*.py` without duplicating prefixes), Rust `tests/probe_<snake_id>_<snake_suffix>.rs`, Go `tests/probe_<snake_id>_<snake_suffix>_test.go` (for both `*_test.go` and `*.go` probes), preserving JS/TS `tests/probe-<id>-*.test.*` backward compatibility and rewriting side-effect `import` & `require.resolve` paths cleanly.
- **Python RED Conservation Scope Precision (`src/core/red-receipt.ts`)**:
  - Fixed `verifyRedReceiptAtGreen()` for `blockKind === 'python'` so keyword arguments (`self.subTest(expires_at=expires_at)`) and local assignments/`for` variables inside newly added `def` test methods no longer falsely trigger `mutates outer static/shared symbol`.
  - Preserved strict outer-state tamper blocking in Python via backslash-folded `global`/`nonlocal` tracking across chained assignments (`_ = SECRET = ...`), tuple/list/starred unpacking (`(SECRET, _) = ...`, `[SECRET, _] = ...`, `*SECRET, _ = ...`), `del (SECRET)`, `for`/`with as` unpacking, walrus `:=`, multi-hop property/subscript mutations (`OBJ.box.val = ...`, `NESTED[0][1] = ...`, `SHARED[0] //= 2`), `del SHARED[0]`, and mutable container in-place methods (`clear`/`append`/`extend`/`update`/`pop`/etc.).
- **Non-Deadlocking Pre-Review Waiver Refresh & Reviewed Block Conservation (`src/core/change-manager.ts`)**:
  - Extended `ReviewedWorkspaceSnapshot` v2 with `allowNoRedReasonAtReview`, per-test-file comment/string-stripped `skipCount` (covering JS/TS/Node `{ skip: true }` / `it.skipIf` / Python `@unittest.skip` / bare `@skip` / `@pytest.mark.xfail` / Go `t.Skip` / Rust `#[ignore]` / C# `[Fact(Skip=...)]` without false-positiving string literals like `"it.skip"`), and per-file reviewed test block snapshots (`blocks`).
  - Eliminated the structural `--refresh-review` deadlock when a valid `--allow-no-red` waiver already existed and was approved before `review` (while keeping legacy snapshots fail-closed, rejecting any post-review waiver addition/mutation or `.red-receipt.json` alteration, and enforcing strict reviewed-block conservation in Gate 5 to block equal-line `assert(true)` neutering or early `return;` / `if (false)` insertions).
- **PreToolUse Read-Only External Store & Segmented Shell Write Guardrails (`hooks/pre-tool-guard.mjs`, `src/adapters/installer.ts`, `hooks.json`)**:
  - Added dedicated read-only protection for `specrule/.stores/` and `specrule/stores.lock` across `Write`/`Edit`/`MultiEdit`/`NotebookEdit` (with case/backslash/traversal/symlink normalization) and quote-aware segmented Shell write detection (`;`, `&&`, `||`, `|`, standalone `&`, preserving `>|` and `&>`), covering explicit redirections (`>`, `>>`, `>|`, `&>`, tight `123>file`), write cmdlets/commands (`tee`, `Set-Content`, `Add-Content`, `Out-File`, `New-Item`, `Remove-Item`, `cp -t` / destination, `mv`, `rm`, `sed -i`, `.NET [IO.File]::*`), nested-quote inline `node -e`/`python -c` file writes, and recursive shell wrapper unwrapping (`bash -c`, `sh -c`, `cmd /c`, `powershell -Command`, `pwsh -c`), while keeping read-only commands, quoted `>`, `cp` reading from `.stores`, and pure `specrule sync --stores` false-positive-free.
  - Upgraded `PreToolUse` hook matchers in `installer.ts` and `hooks.json` to include `MultiEdit|NotebookEdit|Bash` (Claude Code, auto-upgrading legacy `Write|Edit` entries on `specrule update`) and `run_command` (Antigravity).

## [0.7.3] - 2026-12-21

### Security & Fixed (First-Class Invariant Preservation, Strict Deterministic Renames, Windows Long-Path Worktree Safety, Actionable RED Trust Diagnostics & Non-Destructive Finish Review Reuse)
- **First-Class `Invariant` Extraction & Deterministic `RENAMED` Validation (`src/types.ts`, `src/core/spec-parser.ts`, `src/core/delta-merger.ts`)**:
  - Updated `parseLivingSpec()`, `parseRequirementsBlock()`, and `parseDeltaSpec()` to extract non-fenced, non-indented, non-comment `### Invariant:` / `### Invariants` / `### 不变量:` blocks (single-line and multi-line `-`/`*`/`+` lists, including blank-line-separated items) and `## Invariants` / `## 不变量` sections independently of `### Requirement:` bodies while stripping UTF-8 BOMs and rejecting prefix collisions like `### InvariantChecking`.
  - Fixed `mergeDeltaSpec()` so removing or modifying the last requirement in a living spec never silently deletes living `Invariant`s, and hardened `deduplicateInvariantHeadings()` so multi-line invariants sharing a title keyword never collapse distinct detail bodies while preserving original text via order-preserving NFKC deduplication.
  - Widened `## RENAMED Requirements` parsing deterministically to support `-`/`*`/`+`/bare `FROM:`/`TO:`, bold markers (`**FROM**:` and `**FROM:**`), quotes/backticks, `### Requirement:`/`### 需求:` prefixes, and ASCII/full-width colons, while reporting explicit line-numbered `renameErrors` for dangling `FROM:`/`TO:`, empty targets, or any malformed line even after valid pairs.
- **Windows Long-Path Worktree Lifecycle & 5-Guard Safe Fallback Cleanup (`src/core/worktree-manager.ts`)**:
  - Added per-invocation `-c core.longpaths=true` on Windows Git worktree/status/merge/remove/prune calls (never mutating global `~/.gitconfig`), with automatic repo-local `core.longpaths=true` enablement ONLY when unset and a newly created linked worktree actually triggers Windows `MAX_PATH` (248/260), ensuring subsequent user/agent `git status`/`git add`/`git commit` inside deep worktrees succeeds cleanly.
  - Added idempotent `worktree merge --clean` retry for already-merged slice branches, 5-guard TOCTOU-checked Windows extended-length (`\\?\`) `fs.rmSync` + `git worktree prune` fallback strictly confined to clean, non-symlink linked worktrees registered in `git worktree list --porcelain` inside `<repo>-worktrees` and outside CWD, consistent `repoRoot`-relative `meta.worktree` path resolution, drive-root-safe `isPathInsideDir()`, and safer dirty-primary guidance warning against `git stash -u` (which would stash `specrule/` metadata).
- **Zero-Regression Actionable 3-State `--red --test` Trust Diagnostics (`src/core/red-receipt.ts`, `src/commands/verify.ts`)**:
  - Preserved `v0.7.1`'s strict out-of-repo `node_modules` symlink containment in `parseTrustedBaseRedSpecialization()` with zero security regression.
  - Added `isExternalVitestNodeModulesBlocked()` (aligned to Git repo `boundaryRoot` and deep `package.json#bin` target checks) so `VERIFY_COMMANDS_UNTRUSTED` accurately distinguishes `config_untrusted`, `external_node_modules_symlink`, and `cli_override_untrusted` (never misdiagnosing shell injection or `--config` overrides as external symlinks), preserves clean `--test "<cmd>"` arguments in `Fix:`, and refuses to echo raw shell metacharacters (`$(...)`, backticks, `;`, `&&`, newlines) into copy-pasteable `Fix:` hints.
- **Non-Destructive `finish` Review Reuse & Unapproved Deferral Lock (`src/commands/finish.ts`)**:
  - Updated `specrule finish` (`light`, `standard`, and `strict`) to preserve existing passing reviews matching current `codeFingerprint` AND `artifactsFingerprint` with ordered tier rank (`light < standard < strict`) >= `plan.computedTier` (plus `reviewer === 'subagent'` and valid probe receipt for `strict`), preventing boilerplate `SECOND_PASS: skipped` overwrites.
  - Implemented segment-level normalized dedup-append (`mergeReviewNotesMonotonic`) for explicit `finish --notes` and `--allow-no-red` waiver tags (eliminating substring swallowing and duplicate piped segments), preserved `overrideReason`, `degraded`, and approved `deferred` metadata during reuse updates, and blocked automated `finish` archival with `REVIEW_DEFER_APPROVAL_REQUIRED` / `REVIEW_DEFER_BLOCKING` whenever unapproved or blocking deferred items remain.

## [0.7.2] - 2026-12-21

### Security & Fixed (ESM Missing-Export RED Recognition, Concrete Security/Data-Loss `--defer` Blocking, Plain-JDK `AssertionError` Parity & Atomic `abandon`/`worktree remove` Slice Cleanup)
- **Node/V8/Bun ESM Missing Named Export Compile-Phase RED & Anti-Spoof Validation (`src/core/red-receipt.ts`)**:
  - Updated `classifyRedOutput()` to recognize line-anchored Node/V8/Deno/Bun ESM missing named export instantiation `SyntaxError`s as legitimate `weak` compile-phase TDD RED (eliminating false `RED_RECEIPT_INVALID` rejections in pure-TDD Node ESM workflows) and to avoid false-rejecting real `AssertionError` runs whose Vitest test titles or quoted code-frame snippets mention `SyntaxError`, while strictly rejecting real `SyntaxError`/`ParseError`/`IndentationError`/`Unexpected token|end of input` failures (including `FAIL SyntaxError` / `AssertionError: SyntaxError:` spoofing).
  - Hardened `recordRedReceipt()` with per-command static ESM import binding verification (handling multiline `import`, `import { a as b }` original export names, default+namespace imports, and `export { a } from` re-exports while masking regex literals and nested `${...}` template literals), enforcing in-repo relative containment, URL query/hash parity, and target-module export inspection (including multi-variable declarations, nested destructuring, `export * as ns`, and recursive `export * from` barrel re-exports) to block `console.error` spoofing and cross-file symbol borrowing.
- **Concrete Security & Data-Loss `--defer` Blocking Gate (`src/core/change-manager.ts`)**:
  - Exported and hardened `isBlockingDeferItem()` with clause-level splitting (`，,；;。、|`, non-numeric `.`, ` / `, contrast & affirmative co-conjunctions, and `(?<!not|never )yet`) and concrete bilingual security/data-loss defect coverage (auth/authorization bypass, privilege escalation, IDOR, SQL/command/code injection, RCE, path/directory traversal, XSS/CSRF/SSRF, vulnerability, data loss/corruption, double-spend/overspend, supporting space/underscore/hyphen variants and plurals/gerunds).
  - Strictly separated severity-qualifier negation (`non-blocking`, `非阻断`) from defect-absence negation (`未发现`/`没有发现`/`no`/`without`), prevented weakened-severity swallowing (`non-blocking vulnerability`, `no critical auth bypass`, `无严重SQL注入`, `非阻断安全漏洞`), blocked missing-defense deferrals (`无XSS防护`, `without XSS sanitizer`, `no CSRF middleware`), preserved double-negation & uncertainty guards (`并非毫无SQL注入`, `not yet without data loss`, `有无SQL注入未验证`), and kept benign items (`后续补充审计指标统计与日志脱敏埋点`, `依赖注入重构，无SQL注入`, `没有发现严重安全漏洞`, `无严重安全问题`) false-positive-free.
- **Plain-JDK Java `throw new AssertionError(` Unified Assertion Counting (`src/core/red-receipt.ts`, `src/core/change-manager.ts`, `src/core/lexer.ts`)**:
  - Unified `red-receipt.ts` and `change-manager.ts` onto a single shared assertion counter (`SHARED_MULTI_LANG_ASSERT_PATTERN_SOURCE`) supporting zero-dependency plain-JDK `throw new (java.lang.)?AssertionError(` across single-line `if`, multi-line `throw\n  new AssertionError(`, `try/catch`, and inline block comments (`throw/*c*/new`, fixed via token-separating space emission in `lexer.ts`) while ignoring comments, Java `"""..."""` text blocks, Python `# /*` comment style hijacking, and empty-shell custom aliases (`assertEq`/`assertRejects`).
- **Atomic Fail-Closed `abandon` & `worktree remove` Slice Protection (`src/core/worktree-manager.ts`, `src/core/change-manager.ts`, `src/commands/{worktree,abandon}.ts`, `src/cli.ts`, `src/core/errors.ts`, `src/core/atomic-fs.ts`, `src/core/probe-runner.ts`)**:
  - Added `WORKTREE_ACTIVE` error code, `--all-slices` on `specrule worktree remove`, `--force` on `specrule abandon`, and optional `fsync` in `writeFileAtomically()`.
  - `worktree remove <id>` (without `--slice`) now fails closed when live or detached-HEAD slice worktrees remain (never printing silent `metadata cleared`), pre-flights all slices atomically on `--all-slices`, prunes stale manually-deleted worktree registrations before branch deletion, protects active detached-HEAD unmerged commits without `--force`, and prevents prefix-collision cross-change destruction (`chg-a` vs `chg-a-2`) via authoritative private git-admin markers (`specrule-slice.json`), `.specrule.yaml` archive ID inspection, and longest-prefix disambiguation.
  - `abandon <id>` now blocks self-abandon from inside a linked worktree (incl. detached HEAD), scans live worktrees, detached slices, and metadata-less orphan branches (`for-each-ref refs/heads/<prefix>*`), auto-cleans clean merged worktrees/slices, fails closed with `WORKTREE_ACTIVE` on dirty (incl. untracked) or unmerged worktrees/branches without `--force`, durably fsyncs and merges discarded HEAD SHAs into `abandoned.json` before deletion on `--force`, and verifies zero leftover worktrees before moving `changeDir` and deleting the baseline anchor.
  - Set `testTimeout: 30000` in generated `.vitest.probe.config.mjs` and avoided redundant `git status` spawns in internal worktree lookups.

## [0.7.1] - 2026-12-21

### Security & Fixed (Ordinary-Path SQL/Auth Escalation, Monorepo Hoisted Vitest Containment, Git-Bounded Subdirectory Root Discovery & Rust Negative Assertion Coverage)
- **Ordinary-Path Structured SQL DML & Auth Declaration Risk Escalation (`src/core/review-planner.ts`, `src/core/lexer.ts`)**:
  - Added comment+string-stripped `stripCommentsAndStrings()` in `lexer.ts` (preserving Rust `'a` lifetimes) and multi-language balanced-paren `detectAuthDeclarationRisk()` covering JS/TS functions, generics, multiline/typed/single-param arrows, class methods, Python `def`, Rust `fn`, Go receiver `func`, and Java/C# methods.
  - Escalates ordinary production files (and soft-strict paths prior to purity escape) to `strict` (`AUTH_SQL_OR_TENANT`, synced with `hasStrictRiskSignal`) when an access-control declaration pairs with SQL DML or tenant isolation, to `standard` (`AUTH_DECLARATION` / `SQL_DML`) on standalone access-control declarations or structured SQL DML (including lowercase `select * from`), automatically triggering `quick` -> `full` (`exit 4`) while eliminating false positives on pure UI names (`authorizeBanner`), template-string fake declarations, commented SQL, and plain English prose (`"Delete the temporary item from cart"`, `"Please insert into the slot"`, `"Update settings set by user"`, cross-statement strings).
- **Monorepo Hoisted Vitest Specialization Containment (`src/core/red-receipt.ts`)**:
  - Updated `parseTrustedBaseRedSpecialization()` to resolve hoisted `<gitRepoRoot>/node_modules/vitest/vitest.mjs` (including pnpm `.pnpm` in-repo symlinks and linked Git worktrees) strictly within `canonicalRepoRoot`, verifying sibling `package.json` (`name === "vitest"`) on hoisted matches while failing closed immediately on dangling symlinks, out-of-repo `node_modules`/`vitest` symlinks, `/repo-evil` sibling prefixes, and non-Git parents.
- **Git-Bounded Subdirectory CLI Root Discovery (`src/core/paths.ts`, `src/commands/*.ts`)**:
  - Added zero-subprocess `resolveNearestSpecRuleRoot()` and `resolveCommandProjectRoot()` across all 20 non-`init`/`uninstall`/`tools` CLI commands so running SpecRule from subdirectories (e.g., `src/`, `specrule/changes/<id>/`, `packages/billing/src/`) automatically locates the nearest non-symlink `specrule/config.yaml` strictly within the enclosing validated `.git` boundary (`HEAD` / valid `gitdir:`), failing closed on decoy symlink `.git`, forged `.git` files, and symlinked subpackage `specrule/`, never walking upward outside Git or into uninitialized Monorepo siblings, and emitting the root notice solely to `stderr` so `--json` `stdout` remains pure.
- **Rust Multi-Line Negative Assertion & Dual-Lifetime Lexer Hardening (`src/core/traceability.ts`)**:
  - Fixed Rust dual-lifetime (`'a` .. `'b`) single-quote swallowing in `stripCommentsAndStringBodies()` by stripping only valid Rust char literals.
  - Upgraded `computeDiffToTestAudit()` for `.rs` test files with `#[should_panic(...)]` (including `expected = "...) "` and whitespace) and balanced-paren `countRustExtraNegativeAssertions()` supporting `rustfmt` multiline `assert!(...is_err())`, `assert!(!...is_ok())`, `assert!(matches!(..., Err(...)))`, `.unwrap_err()`, and `.expect_err()` while excluding negated positive assertions (`assert!(!r.is_err())`, `assert!(!matches!(r, Err(_)))`), bare control-flow `if matches!`, and non-Rust files.

## [0.7.0] - 2026-12-21

### Security & Fixed (Dual-Anchor Committed Diff Governance, Multi-Language Lexical Assertion & Java `main()` Conservation, Pure-Java Probe Detection, Worktree Lifecycle Polish & `sync --stores`)
- **Dual-Anchor Baseline Governance & Anti-Whitewash Protection (`src/core/git-commits.ts`, `src/core/change-manager.ts`, `src/core/review-planner.ts`, `src/core/spec-index.ts`, `src/core/validator.ts`, `src/commands/verify.ts`, `src/commands/finish.ts`)**:
  - `specrule new` records `baseSha`, `baseTree`, and an out-of-tree Git ref `refs/specrule/anchors/<id>` (including canonical empty-tree anchoring on unborn repos via `git mktree`), cleaned up via optimistic CAS `update-ref -d` on `archive`/`abandon`.
  - Closes the mid-change `git commit` governance blind spot: `computeReviewPlan`, `checkForbidGuardrails`, and `.review-brief.md` audit `baseSha..HEAD` (with `baseTree..HEAD` fallback on `git commit --amend`/`rebase`), unconditionally scan `baseSha..HEAD` for `specrule-forbid` guardrails & `FORBID_RULE_TAMPER` against baseline living specs (defeating decoy/interleaved worktree bypasses and committed forbid-rule deletion), fix Monorepo `relPrefix` double-slash paths, and fail closed with `BASELINE_TAMPERED` whenever `.specrule.yaml`, `refs/specrule/anchors/<id>`, or `.red-receipt.json` (`baseShaAtRed`) drift or point to unreachable Git objects.
- **Multi-Language Lexical String Stripping, Assertion Counting & Safe Java `main()` Conservation (`src/core/lexer.ts`, `src/core/red-receipt.ts`)**:
  - Upgraded `lexer.ts` (`stripCommentsPreservingLiterals` & `findMatchingDelimiterEnd`) and `red-receipt.ts` (`stripStringsForAssertionScan`) to parse Rust raw strings (`r#"..."#`, `br#"..."#`), Rust lifetimes, Java/Python triple-quoted text blocks (`"""..."""`, `'''...'''`), and JS/TS single-quoted strings in lockstep so fake assertions inside literals never inflate counts and comment/brace desyncs cannot occur.
  - Eliminated Rust `.expect(...)` / spaced `. expect(...)` false-positive assertion overcounting and added standard static-imported Java/JUnit assertion recognition (`assertEquals`, `assertThrows*`, `assertTrue`, `assertThat`, etc.) plus Java/C# visibility modifiers on `void test_*()` blocks.
  - Added length-preserving, string-masked Java `main(String[] args)` / `main(String args[])` trailing-call conservation allowing strictly trailing calls to newly added benign `test_*` methods while blocking deletions, reordering, `if (false)`/`return`/`System.exit` (including spaced `System . exit`, `import static java.lang.System.*`, and JUnit `@Test`), and outer static-field/compound mutations.
- **Pure-Java Probe Detection, Default-Package Prod Check & `PROBE_TAG_UNSPECIFIED` Deduplication (`src/core/probe-runner.ts`)**:
  - Updated `detectProjectProbeLang()` to detect pure `javac`/`java` repos without `pom.xml`/`build.gradle` via command inspection (with command-boundary Python matching so paths like `src/py/` never misdetect as Python) and bounded multi-language `src/` file tallying; aligned `probeFileHint('java')` to `.probes/SrProbeAdversarialTest.java`; supported default-package/same-package Java probes referencing `src/` production types; deduplicated repeated `[Tag]` entries in `PROBE_TAG_UNSPECIFIED`.
- **Worktree Lifecycle Polish & `specrule sync --stores` (`src/cli.ts`, `src/commands/worktree.ts`, `src/commands/new.ts`, `src/commands/sync.ts`, `src/core/worktree-manager.ts`)**:
  - Made `--touch` repeatable on both `specrule worktree` and `specrule new` (accumulating and deduplicating repeated & comma-separated globs).
  - Updated `worktree status <id>` (without `--slice`) to aggregate and display all active slices (`slices` array in JSON) and updated `worktree remove <id>` to clean up archived/abandoned change worktrees safely while refusing dirty worktrees or unmerged branches without `--force`.
  - Added `specrule sync --stores` delegating to `syncSpecStores` + `syncExternalStoresIntoSpecIndex` in parity with `specrule update`.
- **Cross-Model Hardening Polish (`src/core/red-receipt.ts`, `src/core/review-planner.ts`, `src/core/protocol.ts`, `src/core/probe-runner.ts`, `skills/specrule-review/SKILL.md`, `src/core/traceability.ts`)**:
  - Added shared `resolvePythonUnittestDottedTestFile()` used by both `parseSafeTargetedRedCommand()` and `extractExplicitTestFilesFromCommand()` to safely authorize Python `python|python3|py [-B] -m unittest` dotted module/class/method targets (including PEP 420 `tests/` & `test_*` namespace directories and Windows backslash paths) while blocking case-insensitive stdlib/built-in shadowing, on-disk casing mismatches, same-name symlink/NTFS-junction directory collisions, in-repo `tests/ -> src/` parent symlinks, dunder segments, trailing `.py` confusion, `>2` trailing segments, shell metacharacters, and dangerous flags (`-k`/`-c`/`-s`/`-p`/`--test-name-pattern=`).
  - Unified `strict`-tier probe guidance across `.review-brief.md` (`noTestRerunDirective`), `protocol.ts` (`AGENTS.md`/`CLAUDE.md`), and `skills/specrule-review/SKILL.md` to explicitly state `1 probe file (2-4 cases, <=12 assertions, <=150 lines)` and listed exact conflicting filenames in `PROBE_TOO_LARGE` errors.
  - Upgraded `countTestCases()` Java/Kotlin scanner to brace/semicolon-aware parsing supporting plain zero-arg non-private `void test_*() {` methods (including multi-line signatures, `strictfp`, `$` in `throws`, inline comments, and `@Test`/`@Disabled`/`@Ignore` deduplication while excluding `;`-terminated interface/abstract declarations), and upgraded `computeDiffToTestAudit()` negative coverage to use full-file line-masked comment & string-body stripping with case-sensitive PascalCase `*Error` + unqualified `assertThrows*`/`expectThrows*` matching (preserving Rust `#[should_panic]` while eliminating `git diff -U0` block-comment FP/FN, string literals, and `assertDoesNotThrow`/`checkNoError` noise).

## [0.6.9] - 2026-12-21

### Fixed & Hardened (macOS Ancestor Symlink CI Fix, Trusted-Base Targeted RED Specialization, Zero-False-Positive Additive Helper/Describe RED Conservation, Bilingual Scenario Parsing & STRICT Waiver Hint Continuity)
- **Bounded Symlink Containment for Managed Blocks (`src/core/managed-block.ts`, `src/adapters/installer.ts`)**:
  - Added explicit `boundaryRoot` containment (`assertNotSymlinkTarget(filePath, boundaryRoot)`) across `installer.ts` (including `.git/info/exclude` boundary calculation and symlinked `.git` rejection), resolving macOS `/var -> /private/var` CI failures and symlinked workspace mounts while strictly rejecting out-of-boundary paths (`../outside`), deep in-repo symlinks, and decoy `.git` directories inside symlinked subtrees.
- **Trusted-Base Shell-Free Targeted RED Specialization (`src/core/red-receipt.ts`, `src/commands/verify.ts`)**:
  - Added `parseTrustedBaseRedSpecialization()` so repositories with an already-trusted `config.verification.testCommand` (`cargo test`, `npx vitest run`, `vitest run`, `pytest`, `python -m pytest`, `go test ./...`) can run single-file/single-target `verify --red --test <scoped>` without spurious `VERIFY_COMMANDS_UNTRUSTED` (exit 3), executing directly via `shell: false` (resolving in-repo `node_modules/vitest/vitest.mjs` with strict realpath containment to prevent external Vitest symlink RCE, supporting Go `./...` & `./pkg/...`, and requiring `.isFile()` on Cargo test targets).
- **Zero-False-Positive Additive Helper & Suite Tolerance in TDD RED->GREEN Conservation (`src/core/red-receipt.ts`)**:
  - Upgraded `computeOutsideSkeleton()` to tolerate pure non-shadowing top-level helper functions (TS/JS `function` including inline object return types, Rust `fn`, Go `func`, Python `def`) and strictly empty newly added `describe`/`context`/`suite` blocks (zero callback params/defaults, zero `.skip`/`.only`/`.todo`, zero hooks), while blocking callback default-arg side effects, imported-object property mutation (`calc.dbl = ...`), assertion aliasing (`const a = assert`), Python `globals()`/`setattr()` import-time default-arg execution, Go `func init()`, Rust `unsafe`, single-char/value-referenced identifier shadowing, and state-mutating added test blocks.
- **Bilingual Chinese Scenario Headings & STRICT Waiver Continuity (`src/core/validator.ts`, `src/core/traceability.ts`, `src/commands/finish.ts`)**:
  - Fixed non-ASCII `\b` regex bugs on Chinese `#### 场景 [S1]:` headings across `validator.ts` (`MISSING_SCENARIO` and `DUPLICATE_SCENARIO_ID`) and `traceability.ts` (`extractScenarioIdsFromMarkdown` and quick micro-spec parsing).
  - Echoes shell-escaped `--allow-no-red "<reason>"` (with Markdown double-backtick framing when backticks are present) in `specrule finish` `PROBE_EVIDENCE_REQUIRED` `Next:` hints without prematurely persisting unverified waivers.

## [0.6.8] - 2026-12-20

### Security & Fixed (CLI Override & Unified Trust Gate, Unbypassable Multi-Language RED->GREEN Conservation, Adapter & Workspace Symlink Containment, Multi-Line SQL Risk Classification & Zero-Follow Fingerprinting)
- **CLI Verification Override Lock & Unified Trust Gate (`src/commands/verify.ts`, `src/commands/finish.ts`, `src/core/verifier.ts`, `src/core/red-receipt.ts`)**:
  - Rejects mismatched or blank/whitespace `--test`/`--lint`/`--build` overrides against configured `specrule/config.yaml` commands with `VERIFY_OVERRIDE_DENIED` (exit 1) across `verify`, `verify --close`, `finish`, and `--refresh-review` (even with `--trust`), plus defense-in-depth blank fallback in `verifier.ts`.
  - Routes ALL executed commands (including ad-hoc CLI overrides on empty config slots and `verify --red`) through the Unified Trust Gate (`VERIFY_COMMANDS_UNTRUSTED`, exit 3) without ever persisting ad-hoc CLI overrides to `$HOME/.specrule/trusted-commands.json`.
  - Tightens safe zero-trust `--red --test` parsing (`parseSafeTargetedRedCommand`) to built-in `node --test` and system-PATH-resolved `python -m unittest` (excluding repo CWD & `node_modules/.bin`), rejecting path separators, `npx vitest`/`pytest`, `%`/`^`/`!` shell metacharacters, and spawning directly with `shell: false`.
- **Unbypassable Multi-Language TDD RED->GREEN Conservation (`src/core/red-receipt.ts`, `src/commands/verify.ts`, `src/commands/finish.ts`)**:
  - Uses comment-masked offset-preserving lexical scanning (`maskCommentsPreservingOffsets`) so commented-out `/* test(...) */` or `/* func Test... */` blocks are never extracted as live tests.
  - Enforces outside-block structural skeleton conservation (`outsideSkeleton`), duplicate block ID count matching, multiline `import` parsing, and strict token-boundary append-only block conservation — defeating tautology swaps, early `return;`, `if (false)`/`if False:`, `try/catch`/`except: pass`, `describe.skip`/`@unittest.skip`, `before` hooks, destructuring/top-level rebinding, and block-tail `function` hoisting or `assert.* = ...` poisoning while preserving benign comments and additive tail assertions.
  - Hard-fails `specrule verify` and `specrule finish` with exit `2` (`RED_RECEIPT_INVALID` / blank `--allow-no-red` `RED_RECEIPT_REQUIRED`) with strictly zero `evidence.md` or `.specrule.yaml` mutation.
- **Symlink & Windows Junction Containment Across Init, Update, Config, Protocol & Managed Blocks (`src/core/safe-path.ts`, `src/adapters/installer.ts`, `src/commands/init.ts`, `src/core/config.ts`, `src/core/protocol.ts`, `src/core/managed-block.ts`)**:
  - Introduces shared `assertSafeProjectPath()` (`lstatSync` per segment + `realpathSync.native` containment) guarding all `specrule/` initialization, `saveConfig`, `writeProtocolManifest`, and adapter installation writes/copies/mkdirs (`ADAPTER_SYMLINK_ESCAPE`), and removes the 3-level ancestor depth limit in `managed-block.ts#assertNotSymlinkTarget`.
- **Linear Multi-Line SQL Risk Classification & Config/Fingerprint Hardening (`src/core/review-planner.ts`, `src/core/config.ts`, `src/core/fingerprint.ts`)**:
  - Adds comment-stripped 8-line sliding-window linear SQL DML/interpolation detection (supporting quoted/hyphenated table names, MySQL multi-table `DELETE`, and Python `%(key)s`/`%r`) wired into both `computeReviewPlan` and `hasStrictRiskSignal`, preventing payment/billing `PURITY_ESCAPE` downgrades without comment false positives or ReDoS.
  - Hardens `createDefaultConfig`/`loadConfigSafe` with explicit key whitelisting (preventing negative `staleDays` and `-0` leaks) and recursive `__proto__`/`constructor`/`prototype` stripping.
  - Hardens `computeWorkspaceFingerprint`, `computeArtifactsFingerprint`, `expandExtraInputs`, and `computeProductionTokenFingerprint` to never follow symlinks/Junctions (immune to external edits, empty-to-non-empty external Junction toggles, POSIX leading-`/` absolute paths, and self-referencing Junction cycles).

## [0.6.7] - 2026-12-20

### Security & Fixed (Adversarial Probe Trust Isolation, Strict Review & Archive Seals, CommonMark Fenced-Block Immunity, Managed-Block Data Safety & SessionStart Hardening)
- **Adversarial Probe Trust Boundary & Anti-Bypass (`src/commands/probe.ts`, `src/commands/verify.ts`, `src/commands/finish.ts`, `src/core/probe-runner.ts`)**:
  - Forbids CLI `--cmd` overrides on native-runner probe languages (JS/TS, Python, and package-resolvable Go) with `PROBE_INVALID`; enforces machine trust (`VERIFY_COMMANDS_UNTRUSTED`, exit 3) on compiled-language `--cmd` and blocks non-TTY self-trust of ad-hoc `--cmd` or native-language `config.yaml#probeCommand` (decoupling non-TTY `verify --trust`/`finish --trust` from silently trusting `probeCommand`).
  - Blocks polyglot probe spoofing (e.g., dropping a fake `.cpp` probe into a pure JS/TS/Python repo) and forbids reusing ordinary `testCommand`/`lintCommand`/`buildCommand` when no probe file was mounted and `.probes/` is not targeted; removes the unmounted Go shortcut when `resolveGoProbeTargetDir` fails; writes ephemeral Vitest probe config exclusively (`wx` + symlink refusal).
  - Hardens `verifyProbeReceiptConsistency` to require a real, non-symlink `.probes/receipt.json` matching `.specrule.yaml`, verify on-disk probe files exist inside `.probes/` with recomputed `probeHash`, and detect post-probe `probeCommand` drift; integrates receipt consistency into `finish` before RED waiver persistence.
  - Hardens `specrule probe --promote` with `changeId` validation, `tests/` & `.probes/` symlink containment, all-or-nothing pre-flight collision checks (refusing different existing files, case-insensitive collisions, and dangling symlinks with `PROBE_INVALID` while staying idempotent on byte-identical content), `wx` exclusive writes with rollback, and dynamic `import()` / `vi.mock()` / `jest.mock()` relative path rewriting.
- **STRICT Review Floor & Archive Re-Verification (`src/commands/review.ts`, `src/commands/archive.ts`, `src/core/change-manager.ts`, `src/core/errors.ts`, `src/types.ts`)**:
  - Closes `strict + --reviewer host` exemption (`REVIEW_DEGRADED_BLOCKED`), forbids downgrading `riskFloor === 'strict'` to `light` even with `--override-tier` (`REVIEW_TIER_DOWNGRADE`), and locks non-TTY CLI sessions against self-approving `--override-tier` on `strict`, `--allow-degraded` on `strict`, or `--adjudicate-probe spec-gap` (zero env-var bypass; requires detailed `UNSPECIFIED: ...` note).
  - Enforces non-TTY strict archive/finish seals and fails closed on missing `review.artifactsFingerprint` (`REVIEW_STALE`), defeating manual `.specrule.yaml` tampering (`degraded: true`, `overrideReason`, `spec-gap`); records explicit `forced: true`, `forcedAt`, `evidence.md` audit entries, and loud warnings on `archive --force`.
  - Upgrades `--defer` blocking detection (`isBlockingDeferItem`) with NFKC + Unicode `\p{Cf}` format-char stripping (ZWSP, soft hyphen, word joiner, LRM/RLM), underscore/whitespace-tolerant Chinese & English blocking terms (`严重`/`阻断`/`高危`/`安全漏洞`/`Sev-1`/`P0`/`CRITICAL`/`BLOCKING`), and double-negation-safe benign negation guards (`无严重问题`, `严重性：低`, `非阻断`, `not a P0`, `non-blocking`).
  - Blocks `archive --skip-specs` with `ARCHIVE_SKIP_SPECS_BLOCKED` whenever any delta spec exists under `specs/` (including symlinks/junctions) unless `--force` is explicitly passed.
- **CommonMark Fenced Code Block & HTML Comment Immunity (`src/core/markdown-fence.ts`, `spec-parser.ts`, `delta-merger.ts`, `traceability.ts`, `spec-index.ts`, `validator.ts`)**:
  - Added shared `computeFencedLineMask`, `maskMarkdownFencedCodeBlocks`, `maskMarkdownCodeForInlineDirectives`, and `stripHtmlCommentsOutsideCode` preserving exact 1-based line numbers, verbatim fenced bodies (including PEP-8 multi-blank code blocks), nested 4-backtick fences, blockquote/list container depth limits (preventing premature close on `> \`\`\`` / `- \`\`\`` / 6-space indent), backslash-escaped backticks, paragraph-bounded inline spans, and cross-fence/inline HTML comments.
  - Neutralizes fake `### Requirement:`, `#### Scenario`, `### Invariant:`, `## REMOVED Requirements`, `specrule-forbid`, `specrule-migrate-contract`/`specrule-retire-contract`, and `PLACEHOLDER_SPEC` inside code blocks; fixes JS `\Z` EOF regex bug in `extractDeclaredContractsFromSpec`; reports unclosed fences as `SPEC_UNCLOSED_FENCE`.
- **Zero-Data-Loss Managed Blocks & Live SessionStart Hook (`src/core/managed-block.ts`, `hooks/session-start.mjs`)**:
  - Rewrote `managed-block.ts` with nearest-pair standalone marker scanning (ignoring inline/fenced/4-space-indented examples), full cleanup of duplicate blocks while preserving intervening user text and unclosed-START suffix content, BOM & CRLF preservation, `blockBody` safety checks (rejecting standalone `START`/`END` & unclosed fences), and symlink/junction ancestor refusal.
  - Upgraded `hooks/session-start.mjs` with cycle-safe logical + `realpathSync.native` root discovery (Monorepo subdirs & Windows junctions), live `config.yaml` YAML parsing (handling sequence block scalars `- |`, multiline flow `{ ... }`, quote-tail rejection, and omitted-key defaults without same-mtime stale `protocol.json`), and CommonMark fence-safe living-spec invariant fallback.
- **CI Test Stability (`tests/v066-hardening.test.ts`)**: Switched Python `unittest` invocations to `python -B -m unittest` to eliminate Linux ext4 same-second `.pyc` cache reuse flakes.

## [0.6.6] - 2026-12-20

### Security & Fixed (Full-Gate Zero-Side-Effect `--refresh-review` & Real-Time Symlink-Safe PreToolUse Hook)
- **Full-Gate Zero-Side-Effect Post-Review Refresh (`src/core/change-manager.ts`, `src/core/verifier.ts`, `src/commands/verify.ts`)**:
  - Upgraded `.reviewed-snapshot.json` to `version: 2` (`counterVersion: 2`), replacing the legacy JS-only test counter with unified 8-language `countTestCases(content, rel)` + cross-language `assertionCount`, binding `artifactsFingerprint`, `livingSpecsHash`, `configHash` (`specrule/config.yaml`), `storesHash` (`specrule/.stores/` + `stores.lock`), `specIndexHash` (`specrule/spec-index.json`), `.red-receipt.json` presence + SHA-256, `sensitiveFiles` (`.github/**`, `.husky/**`, `package.json`, lockfiles, build configs), and `oversizedFiles` (`>256KB` prod / `>4MB` test); legacy/incomplete snapshots are fail-closed rejected with `REVIEW_REFRESH_DENIED`.
  - Pre-flight rejects `--refresh-review` combined with `--allow-no-red` or `--test`/`--lint`/`--build` overrides, prohibits `--allow-no-red` from waiving an already-recorded RED receipt, enforces unchanged config/specs/stores/index/CI/oversized hashes, 100% scenario traceability, intact RED→GREEN conservation, `specrule-forbid` guardrails, living-contract integrity, and non-shrinking test/assertion counts while preserving legitimate `tasks.md` checkbox updates.
  - Defers `.specrule.yaml` AND `evidence.md` writes on `--refresh-review` until every gate passes so rejected or failing refreshes leave `.specrule.yaml`, `.reviewed-snapshot.json`, `evidence.md`, and `spec-index.json` byte-for-byte unchanged.
- **Real-Time Symlink-Safe Bounded `PreToolUse` Hook (`hooks/pre-tool-guard.mjs`)**:
  - Locates the nearest ancestor repo root via both logical and `realpathSync.native` paths (supporting Monorepo subdirectories and symlink/junction `cwd`), parses live `workflow.guardMode` directly from `specrule/config.yaml` with indentation- & block-scalar-aware YAML parsing (supporting flow YAML, blocking block-scalar hijacking, refusing stale `protocol.json: off` fallback on invalid values, and syncing `activeGuardMode` before reading `config.yaml` so read errors in `block` mode fail closed).
  - Resolves paths segment-by-segment via `fs.realpathSync.native` (blocking `docs/./plans/`, `docs/x/../plans/`, Windows drive-relative `C:docs\plans\x.md`, symlinks, and Windows junctions while ignoring outside-repo paths and skipping empty `file_path: ""` fallbacks), and enforces a 2MB stdin safety cap without duplicate stderr output in `--plain` mode.

## [0.6.5] - 2026-12-20

### Added & Fixed (Lossless Quick-to-Full Escalation, Unicode Capability Names, Python Docstring Traceability & Clean Uninstall)
- **Lossless `quick` → `full` `exit 4` Auto-Escalation & Aligned Risk Classification (`src/core/change-manager.ts`, `src/commands/verify.ts`, `src/commands/finish.ts`, `src/core/review-planner.ts`, `src/types.ts`)**:
  - `verify --close` exit-4 auto-escalation now invokes `upgradeChangeMode(..., { noTasks: true, escalatedFromQuick: true })` so it no longer creates an unrequested empty `tasks.md` (eliminating `TASKS_INCOMPLETE: 0/1` traps), losslessly migrates concrete quick micro `spec.md` `[Sn]` scenarios & `### Invariant:` into `specs/<cap>/spec.md` without placeholders (idempotent across repeated upgrades), records `escalatedFromQuick` / `escalatedFromQuickAt` audit metadata surfaced in `.review-brief.md`, removes the contradictory `specrule mode ... full` warning after already upgrading, provides two deterministic continuation paths (recommended regression `--red`, or explicit audited `--allow-no-red`), and strictly rejects blank/whitespace `--allow-no-red` reasons while keeping `STRICT` blind probes and contract gates mandatory.
  - Aligned `review-planner` risk classification by adding `createHmac`, `timingSafeEqual`, `hmac.new`, and `hmac.compare_digest` to `STRICT_CONTENT_REGEX` and word-boundary `token`/`tokens` to `SOFT_STRICT_PATH_TOKENS` (catching `src/cache/tokenCache.ts` crypto/token logic while keeping `src/utils/tokenizer.ts` `LIGHT` with zero false positives).
- **Safe Unicode / CJK Capability Names (`src/core/paths.ts`, `src/core/errors.ts`, `src/core/change-manager.ts`)**: Added `sanitizeCapabilityName` supporting NFC-normalized Unicode/CJK capability directories (e.g., `-c 计费`, `-c 用户-认证`) while keeping pure-ASCII compatibility and throwing `INVALID_CAPABILITY_NAME` (before creating any change files) on empty inputs, `.`/`..`, leading/trailing dots, path separators, control characters, Windows reserved device names (`CON`/`NUL`/`COM1-9`/`LPT1-9`), or >80-char names, paired with `path.relative` containment checks inside `specs/`.
- **Python Syntax-Position Docstring `[Sn]` / `@spec Sn` Traceability (`src/core/traceability.ts`)**: Extended `scanScenarioTraceability` on `.py` test files to inspect the first logical statement inside `def test_*` / `async def test_*` (including multi-line signatures, raw/unicode triple- or single-quoted docstrings up to 40 lines, explicitly excluding `f`/`b` strings and subsequent body strings) and widened Python decorator lookback so multi-decorator `@pytest.mark.skip` / `@unittest.skip*` stacks accurately mark scenarios `skipped`.
- **Whitelisted Empty Ancestor Pruning on Uninstall & `core.quotepath=false` Worktree Listing (`src/adapters/installer.ts`, `src/core/worktree-manager.ts`)**: `uninstallToolAdapters` now walks upward pruning strictly empty directories within the adapter top-directory whitelist (refusing symlinks via `lstatSync`, never crossing `projectRoot`, stopping immediately on any user file), removing leftover empty `.claude/commands` / `.claude` directories; `listWorktrees` now passes `-c core.quotepath=false` so Chinese/Unicode worktree paths never appear octal-escaped.
- **Stale Active Change Hints on `CROSS_CHANGE_CONFLICT` & `list` (`src/core/validator.ts`, `src/commands/list.ts`)**: Added `getChangeStaleDays` (reading `.specrule.yaml` `updatedAt`/`createdAt` with directory mtime fallback) so active changes stale for `>= 14` days surface `[STALE: Xd]` alongside an actionable `specrule abandon <id> --reason "..."` command without auto-deleting or changing exit codes.

## [0.6.4] - 2026-12-20

### Added & Fixed (Cross-Process Trust Locking, Audited Contract Migration, Scoped Attribution & Read-Only Guardrails)
- **Cross-Process Trust Store Lock & Windows Rename Retry (`src/core/atomic-fs.ts`, `src/core/trust.ts`)**: Added exclusive lockfile locking (`openSync('wx')` + `{ pid, createdAt, token }`, atomic rename-and-verify stale-lock reclamation treating `EPERM` on `kill(pid, 0)` and young empty locks as alive, nonce-verified release, fail-closed `TRUST_LOCK_TIMEOUT`) plus bounded jitter retry on transient Windows `EPERM`/`EBUSY`/`EACCES` rename contention while failing fast on `EROFS`/`ENOENT`. Eliminates concurrent Windows `EPERM` crashes and silent read-modify-write lost writes on `trusted-commands.json`.
- **Audited Contract Test Migration & Retirement (`src/core/spec-index.ts`, `src/core/review-planner.ts`, `src/commands/verify.ts`, `src/commands/finish.ts`, `src/core/change-manager.ts`)**: Added Delta-Spec native directives `<!-- specrule-migrate-contract: old -> new -->` and `<!-- specrule-retire-contract: old | reason -->` strictly gated on `## MODIFIED Requirements` / real `## REMOVED Requirements` (rejected on pure `ADDED` changes, silent shrink without `REMOVED`, cross-capability hijacks, or echoing reasons), prominently surfaced in `.review-brief.md`, re-validated on `archive`/`sync`, and pruning migrated/retired old `contractTests` plus moving physically deleted `paths` to `aliases`.
- **Change-Scoped Scenario Attribution & Order-Preserving NFKC Invariant Deduplication (`src/core/traceability.ts`, `src/core/spec-index.ts`, `src/core/delta-merger.ts`)**: Prioritizes change-scoped test files (`.red-receipt.json`, `mergedCommits`, git dirty/untracked, `touchGlobs`) over full-repo fallback so sibling capabilities sharing `[S1]`/`[S2]` never cross-contaminate `contractTests` or miss baseline refreshes; deduplicates `### Invariant:` headings via order-preserving NFKC normalization across living-spec merges and indexing.
- **Deterministic Read-Only Store & Living-Spec `specrule-forbid` Guardrails (`src/core/spec-index.ts`, `src/commands/verify.ts`, `src/commands/finish.ts`, `src/core/change-manager.ts`)**: Enforces optional `<!-- specrule-forbid: /regex/flags | reason -->` rules declared in read-only stores (`specrule/.stores/`) and baseline living specs (`HEAD:specrule/specs/`) across contiguous `+` added production diff blocks (excluding comments & test files, with bounded window scanning, ReDoS/invalid-regex `FORBID_INVALID_RULE`, baseline tamper `FORBID_RULE_TAMPER`, and `GUARDRAIL_VIOLATION` hard stops).
- **Autopilot Draft-Before-Pause & Python `unittest.TestCase` Probe Guidance (`src/core/protocol.ts`, `skills/specrule-using/SKILL.md`, `src/core/review-planner.ts`, `src/commands/finish.ts`, `src/core/change-manager.ts`)**: Instructs agents to persist a draft `specrule/changes/<id>/` capturing verbatim user error codes/constants before pausing for `full`-mode confirmation, and surfaces an actionable `unittest.TestCase` probe note in `.review-brief.md` and `PROBE_EVIDENCE_REQUIRED` when a Python repo runs on a host without `pytest`.

## [0.6.3] - 2026-12-19

### Fixed (Cross-Language Risk Tokenizing, 8-Language Contract Counting & Non-Standard Git Hardening)
- **PascalCase / CamelCase Risk Path Tokenization (`src/core/review-planner.ts`)**: Added acronym- and digit-aware ASCII path tokenization (`extractPathRiskTokens`) alongside existing path regexes across `HARD_STRICT`, `SOFT_STRICT`, and `STANDARD` tiers so Java/C#/Kotlin/TS CamelCase filenames (`AuthController.java`, `AuthenticationService.java`, `AuthorizationFilter.cs`, `SecurityFilter.java`, `JWTVerifier.java`, `OAuth2Client.java`, `PaymentService.cs`, `LedgerPager.java`) accurately trigger risk escalation while avoiding false positives on `AuthorService.java`, `authentic.ts`, `ClockService.ts`, `Syntax.ts`, `Restore.ts`, `Tokenizer.ts`, and `Secretary.java`.
- **Unified 8-Language Test Case Counter & Lossless Legacy Baseline Migration (`src/core/traceability.ts`, `src/core/spec-index.ts`)**:
  - Exported a single extension-gated `countTestCases(content, filePath)` shared by Diff-to-Test auditing and `spec-index.json#contractTests` binding — stripping comments & string literal interiors (preserving Rust `#[tokio::test]`, nested comments, raw/verbatim strings, Java text blocks, and Python triple-quoted docstrings) while excluding `describe(` wrappers and skipped/ignored declarations (`it.skip`, `it.skip.each`, `test.skipIf`, `@Disabled`, `@Ignore`, `#[ignore]`, `[Fact(Skip=...)]`, `DISABLED_*`, `@pytest.mark.skipif`, `@unittest.skip`).
  - Fixes silent `contractTests: []` / `+0 test case(s)` on Java, C#, C++, and `#[tokio::test]` Rust repositories while adding `ContractTestBaseline.counterVersion: 2` and a frozen `countTestCasesLegacyV1` fallback so existing pre-`v0.6.3` `spec-index.json` repositories upgrade without false `CONTRACT_TEST_SHRINK` yet still block genuine test deletions.
- **Non-Standard Git Topology Slice RED Guard (`src/core/red-receipt.ts`)**: Replaced the `basename(commonDirAbs) === '.git'` assumption in `findRegisteredSliceWorktreeMatch` with `git worktree list --porcelain -z` (with automatic legacy non-`-z` C-unescaping fallback for Git < 2.36), uniformly covering standard repos, `--separate-git-dir`, git submodules, and bare-repo linked worktrees (with fail-closed protection on `prunable` primary worktrees, `>32` bare sibling worktrees, or corrupt/unreadable non-`ENOENT` `.specrule.yaml`, while never blocking primary or ordinary developer worktrees).
- **Whitelisted `--test=` Flag Scoping & Symlink Containment (`src/core/red-receipt.ts`)**: Extended `extractExplicitTestFilesFromCommand` to parse whitelisted `key=value` test flags (`--test`, `--test-file`, `--tests`, `--file`, `-t`) with quoted-space and POSIX backslash support + `fs.realpathSync.native` root containment, rejecting unrelated flags (`--test-timeout`, `-Dtest`, `--reporter`) and traversal paths.
- **Zero-Truncation `Tracked Diff Stat` (`src/core/review-planner.ts`)**: Switched `collectGitDiffSummary` from fixed-width `git diff --stat` to `git diff --numstat --no-renames --no-ext-diff --no-textconv -z` so ultra-deep Monorepo `specrule/` files (`evidence.md`, `proposal.md`, `.specrule.yaml`) never leak into `.review-brief.md` via path truncation while preserving legitimate `docs/spec.md`, binary (`Bin`), and 40-file bounded summaries.

## [0.6.2] - 2026-12-19

### Fixed (Monorepo Subdirectory Unified Git Paths, Slice Worktree Realpath RED Guard & Native Realpath Trust Key)
- **Full Same-Root Monorepo Subdirectory Git Path Normalization (`src/core/git-commits.ts`, `worktree-manager.ts`, `review-planner.ts`, `traceability.ts`, `red-receipt.ts`, `spec-index.ts`, `change-manager.ts`)**:
  - Added unified `resolveGitProjectContext(projectRoot)` (`git rev-parse --is-inside-work-tree --show-toplevel --show-prefix`), `toProjectRelPath`, and NUL-delimited (`-z`) `git diff --name-status` / `git status --porcelain` parsers so Monorepo subprojects (e.g. `packages/ledger/`) align repo-root Git paths with `projectRoot`-relative paths without ever double-stripping `git ls-files`.
  - **M1 (`worktree-manager.ts`)**: `worktree merge --slice` now ignores the current package's `specrule/` metadata updates when checking primary worktree dirtiness (enabling sequential multi-slice merges with zero intermediate commits) while matching both project-relative and repo-root-relative `touchGlobs` and preserving strict out-of-bounds edit guards across sibling packages.
  - **M2 (`review-planner.ts`)**: `.review-brief.md` and `computeReviewPlan` exclude nested `specrule/` metadata (including ellipsis-truncated `--stat` `.specrule.yaml` paths) and package-root `dist/` artifacts without misclassifying legitimate `src/dist/*` production files, while scanning full-repo untracked and tracked sibling-package edits so cross-package high-risk changes still trigger `STRICT`.
  - **M3 (`traceability.ts`)**: `computeDiffToTestAudit` resolves renamed, merged, uncommitted, and non-ASCII test paths cleanly via `-z` parsing, `newlyAddedTestFiles` rename-chain tracking, and original repo-root `gitPath` for `git show`, eliminating false `DELETED:` reports and preserving rename-shrinkage detection.
  - **M4 (`red-receipt.ts`)**: `listTargetTestFiles` narrows RED snapshots to dirty test files inside the current subproject (and for already-committed RED tests, prefers explicit existing test files referenced in `--test` before falling back to full scan); `findRegisteredSliceWorktreeMatch` resolves relative `worktreeSlices[*].worktree` against `primaryRepoRoot` and fails closed when primary `.specrule.yaml` is unreadable/corrupt inside a linked worktree.
  - **M5 (`spec-index.ts`, `change-manager.ts`)**: `updateSpecIndex` binds clean `projectRoot`-relative `contractTests` & `paths` in Monorepo subdirectories (including `[Sn]` scenario-traced test files from 1-Pass primary-branch committed RED + slice worktree workflows), `checkLivingContractIntegrity` stays backward-compatible with legacy repo-root-prefixed contract entries, and `archiveChange` best-effort prunes dead `worktreeSlices` whose directory and branch no longer exist.
- **Exact Slice Worktree RED Guard (`src/core/red-receipt.ts`)**: Replaced branch-prefix + `.git`-file heuristic with primary-worktree `.specrule.yaml` `worktreeSlices[*].worktree` canonical path matching (`git rev-parse --git-common-dir --show-toplevel --show-prefix`), reliably blocking accidental `verify --red` inside registered slice worktrees even in **detached HEAD** or **monorepo subdirectories**, while eliminating any possibility of false positives on the primary worktree or ordinary developer git worktrees.
- **Native Realpath Trust Key Canonicalization (`src/core/trust.ts`)**: Upgraded `normalizeRepoKey` to use `fs.realpathSync.native` (keeping `.toLowerCase()` strictly on `win32`) so macOS default case-insensitive APFS volumes align to true on-disk canonical casing without ever causing cross-repository trust key collisions on case-sensitive APFS or Linux volumes. *Migration note: macOS users who previously trusted a repository accessed via non-canonical path casing may see a one-time re-trust prompt after upgrading to v0.6.2.*

## [0.6.1] - 2026-12-19

### Added & Improved (Polyglot Probe Mounting, Python `unittest` Fallback & On-Demand Subagent Playbook)
- **Python `unittest` Zero-Config Probe Fallback (`src/core/probe-runner.ts`)**:
  - Automatically falls back to a stdlib `importlib.util.spec_from_file_location` `unittest` loader (`python -B -c ... <abs-paths>`, registering unique `sr_probe_<i>` modules in `sys.modules` for `@dataclass`/`mock.patch` compatibility, `shell: false`, `PYTHONPATH` prepending `projectRoot`, `PYTHONDONTWRITEBYTECODE=1`) when `pytest` is unavailable or `verification.testCommand` prefers `unittest` — supporting dotted/hyphenated valid probe filenames (e.g. `__sr_probe_adversarial.test_security.py`), returning exact exit codes `0` (pass) / `1` (fail) / `2` (syntax/load error) / `5` (0 tests discovered), and leaving zero `__pycache__` pollution.
  - Widened `PROBE_FILE_REGEX` to accept `__sr_probe_[A-Za-z0-9._-]*.{py,go,rs,c,cc,cpp,cxx,cs,java,kt}` alongside existing language-idiomatic probe filenames, added language-aware `probeFileHint(lang)` across CLI prompts/errors, recognized Rust integration-test crate imports (`use <crate>::...`), and updated static probe tag auditing (behavior improvement) to tokenize snake_case & CamelCase identifiers (`test_Invariant_*`, `TestInvariant*`, declared `test_s1_*`) while continuing to reject `invariants`, `InvariantX`, untagged cases, and undeclared `[S99]` tags.
- **Rust Zero-Config Integration Test Mounting & General Compiled Probe Mounts (`src/core/probe-runner.ts`, `src/types.ts`, `src/core/config.ts`, `src/core/trust.ts`, `src/commands/probe.ts`, `verify.ts`, `finish.ts`)**:
  - Rust (`Cargo.toml`): automatically mounts `.rs` probes as `tests/sr_probe_exec_<rand>.rs`, runs `cargo test --test <stem>` without touching `Cargo.toml`, and removes both temp files and newly created empty `tests/` directories in `finally`.
  - C# / Java / Kotlin / C / C++: supports explicit repository-contained mount directories via `// specrule-probe-dir: <rel-dir>` or `verification.probeTargetDir`, paired with `--cmd` or locally trusted `verification.probeCommand` (`VERIFY_COMMANDS_UNTRUSTED` fail-closed trust gate + `specrule probe --trust` / `verify --trust`).
  - Hard security guardrails: zero-shell-injection `argv` (`shell: false`) execution for CLI-generated runners + strict `[A-Za-z0-9._-]*` probe filename validation, segment-by-segment `lstatSync` symlink & Windows trailing-dot rejection, `realpathSync` containment checks blocking `..`/absolute paths/`.git`/`specrule`, atomic `COPYFILE_EXCL` no-overwrite mounting (including Java `package` subdir + `public class <Name>.java` alignment & Windows reserved device name guard, Rust virtual `[workspace]` guard), fail-closed corrupt trust store handling, and actionable `PROBE_RUNNER_REQUIRED` hints including copy-pasteable `--tier standard --override-tier "<reason>"` guidance.
- **On-Demand Host-Agnostic Subagent Orchestration Playbook (`skills/specrule-execute/references/subagent-playbook.md`, `src/core/red-receipt.ts`, `src/commands/worktree.ts`)**:
  - Added a compact (~55-line) on-demand orchestration playbook with hard trigger gates (skip subagents on 1–2 file tasks; dispatch only for `>=2` disjoint `[files:]` slices / `>=3` files or `STRICT` blind probes), minimal context packets, 1-pass primary-branch RED -> parallel slice worktree GREEN -> single-pass merge ordering, fast single-session fallback when subagents stall/unavailable, and retry/escalation caps (`1` implementer retry / `2` review-probe attempts) with `mergedCommits` closure.
  - Added a surgical guard in `recordRedReceipt` rejecting accidental `--red` recording inside SpecRule slice branches (`specrule/<changeId>-<slice>`) while never blocking ordinary developer git worktrees.
  - Wired explicit references to `subagent-playbook.md`, `implementer-prompt.md`, `spec-reviewer-prompt.md`, and `quality-reviewer-prompt.md` across `specrule-execute`, `specrule-worktree`, and `specrule-review` without adding new top-level skill directories or CLI subcommands.

## [0.6.0] - 2026-12-18

### Added (Worktree Write-Set Orchestration & Multi-Repo Read-Only Shared Spec Stores)
- **Isolated Git Worktree & Static Write-Set Conflict Prevention (`src/core/worktree-manager.ts`, `src/commands/worktree.ts`, `specrule worktree`)**:
  - Added single aggregated `specrule worktree <create|list|status|merge|remove>` command (keeping total CLI subcommands capped at 23 and Core Workflow Daily 5 clean).
  - Added `--touch <globs>` on `specrule new` (persisted as `touchGlobs` in `.specrule.yaml`) and `[files: ...]` slice annotations in `tasks.md` with static pairwise overlap blocking (`WORKTREE_WRITE_SET_CONFLICT`) and out-of-bounds edit detection (`outOfBoundsFiles`).
  - Safe sibling worktree isolation (`../<repo>-worktrees/<slug>`), full `--slice` multi-slice lifecycle (`create`/`list`/`status`/`merge`/`remove`), dirty-worktree & `MERGE_HEAD` guards, atomic `git merge --abort` on conflicts, and upgraded host-agnostic parallel subagent orchestration protocol in `skills/specrule-worktree/SKILL.md` and `skills/specrule-execute/SKILL.md`.
  - Exact post-merge review & contract baseline (`src/core/git-commits.ts`): `worktree merge` records ancestry-verified `mergedCommits` (`baseSha..mergeSha` + merge-time `files` snapshot for shallow-clone fallback) into `.specrule.yaml` and prunes dead `worktreeSlices`, preserving `STRICT` risk tiers, Diff-to-Test rename-shrinkage checks, and `spec-index.json` path/contract bindings even after `worktree merge --clean` leaves `git diff HEAD` empty.
- **Read-Only Multi-Repository Shared Spec Stores (`src/core/stores.ts`, `src/core/spec-index.ts`, `specrule update/context/doctor`)**:
  - Added optional `stores:` configuration in `specrule/config.yaml` supporting read-only local directory paths and shallow-cloned Git repositories (reusing host Git credentials; zero writeback, zero new top-level commands, zero `.specrule/` root dot-dir).
  - Cached read-only snapshots strictly under `specrule/.stores/<name>/` (excluded from workspace fingerprints and `.gitignore`) with exact SHA locks in `specrule/stores.lock`.
  - Automatically indexed external shared invariants into `specrule/spec-index.json` under the `store:<name>/` namespace (`source: store:<name>@<sha>`) for proactive injection into `session-start`, `specrule context`, `specrule new`, and verification briefs.
  - Enforced fail-closed pull on `specrule update` when uncached (preserving prior cache with warnings on transient failures), graceful offline warnings on `context` (with opt-in `workflow.storesOnMissing: error`), and `specrule doctor` store health reporting.

## [0.5.9] - 2026-12-18

### Added & Fixed (Lexical Scanner, 8-Language Support & Automated Release Docs)
- **Zero-Dependency Lexical Scanner (`src/core/lexer.ts`, `src/core/red-receipt.ts`)**: Replaced naive `//.*$` comment stripping and raw `{}` brace counting with a ~200-line zero-dependency lexical scanner that preserves string/template/char/regex literals (`'https://example.com'`, `expect('{').toBe('{')`), handles single-line unbraced arrow-function tests, and remains Rust lifetime (`'a`/`'static`) safe.
- **8-Language Native Support + Universal `@spec Sn` Fallback (`src/core/review-planner.ts`, `src/core/traceability.ts`, `src/core/red-receipt.ts`, `src/core/config.ts`, `src/core/probe-runner.ts`)**:
  - Extended test path detection (`*_test.*`, `test_*.*`, `*Test.*`, `*Tests.*`, `*.Tests/`) and production path exclusion across **JS/TS, Python, Go, Rust, C, C++, C#, and Java/Kotlin**.
  - Added Python bare `assert` + `unittest.TestCase`, Go `t.Run` + `testify` + temporary package-dir `go test` probe execution (with guaranteed `finally` cleanup), Rust `#[tokio::test]` + `use crate::`, C (`void test_*` / Unity `TEST_ASSERT_*`), C++ (GoogleTest `TEST`/`TEST_F`/`EXPECT_*`/`DISABLED_*`, Catch2 `TEST_CASE`/`REQUIRE`), C# (`[Fact]`/`[Theory]`/`[Test]`/`[TestMethod]`/`Assert.*`), and Java/Kotlin (`@Test`/`Assertions.*`).
  - Added universal comment-based `@spec Sn` traceability fallback in test files so any language (Zig, Swift, Ruby, PHP, Lua, etc.) never gets falsely blocked by `SCENARIO_TRACE_INCOMPLETE`.
  - Added `CMakeLists.txt` (`ctest`/`cmake`), `.NET` (`dotnet test`/`dotnet build`), Maven (`mvn`), and Gradle auto-detection in `detectProjectVerificationCommands`.
  - Prevented non-JS probe files from ever falling back to `node --test` (throwing explicit `PROBE_RUNNER_REQUIRED` with actionable `--cmd` guidance).
- **Grouped CLI Help, Anti-Anchoring Skills & Automated Release Notes (`src/cli.ts`, `skills/`, `scripts/extract-changelog.mjs`, `.github/workflows/release.yml`, `README.md`, `README_en.md`)**:
  - Grouped `specrule --help` into **Core Workflow (Daily 5)** (`init`, `new`, `verify`, `finish`, `doctor`) vs advanced/maintenance sections while keeping all 22 commands 100% compatible.
  - Updated bundled skills to state explicitly that `[S1]`/`[S2]` is a minimum floor (not a 2-scenario cap) to prevent artificial test shrinkage.
  - Backfilled `CHANGELOG.md` (`v0.5.2`–`v0.5.9`), wired `scripts/extract-changelog.mjs` into `release.yml` for structured GitHub Release notes, and published honest Language & Adapter verification matrices in both READMEs.

## [0.5.8] - 2026-12-18

### Fixed (16 Roundtable-Verified Reliability, Security & Local Stealth Fixes)
- **Fail-Closed Config & `--tools` Parsing (`src/commands/init.ts`, `update.ts`, `uninstall.ts`)**: Switched to `loadConfigSafe()` so malformed `specrule/config.yaml` aborts cleanly (exit 1) instead of silently overwriting config or deleting tracked files; explicit `--tools` matching zero valid IDs now aborts without overwriting `config.tools`.
- **`--local` Stealth Mode Hardening (`src/adapters/installer.ts`, `src/cli.ts`, `src/commands/doctor.ts`)**:
  - Extended `isGitTrackedFile()` protection to skills, commands, hooks, and Antigravity plugin on both install and uninstall; refused `--local` when `specrule/config.yaml` is already Git-tracked; narrowed `.git/info/exclude` to `specrule/` when uninstalling without `--purge-specs`.
  - Added `--no-local` and `--no-gitignore-adapters` to `specrule update` for clean exit and managed-block removal, plus `git rev-parse --show-prefix` support for Monorepo subdirectories.
  - Pruned orphaned `.agents/skills/specrule-*` when switching to dedicated-skills tools (preserving user skills) to eliminate `doctor` permanent drift loops; removed `.gemini`/`GEMINI.md` overlap from `antigravity.detectPaths`; guarded `.claude/settings.json` against `null`/`[]` roots.
- **Core Engine & Hook Fixes (`src/core/config.ts`, `fingerprint.ts`, `protocol.ts`, `src/commands/finish.ts`, `hooks/session-start.mjs`)**:
  - Fixed Bun script detection to emit `bun run <script>` instead of built-in `bun test`/`bun build`; stripped non-array `riskGlobs`/`quickForbiddenPaths`.
  - Displayed untrusted commands before `finish` trust prompts with `try/catch` exit 3, respected `requireTdd: false`, propagated hang exit codes `124`/`125`, and deferred `--allow-no-red` persistence until non-RED gates pass.
  - Hashed quick-mode top-level `spec.md` in `computeArtifactsFingerprint`; upgraded workspace disk cache to `v2` (`bigint` `mtimeNs`/`ctimeNs`/`size` + 1.5s racy guard, OS-aware case keys, preserved space-prefixed paths).
  - Scanned all active changes for `STALE_CHANGE` before truncating `session-start.mjs` display; added `explore` phase Chinese next-step hint; updated CLI help tool count to 24.

## [0.5.7] - 2026-12-18

### Changed (Active Agent Auto-Detection & On-Demand `.agents/skills/`)
- Replaced hardcoded `['claude', 'codex', 'antigravity']` auto-init defaults in `src/commands/init.ts` with runtime environment detection (`detectActiveAgentTools`) merged with workspace markers (`detectToolsInWorkspace`), falling back cleanly to `['universal']` in blank directories.
- Made `.agents/skills/` generation on-demand in `src/adapters/installer.ts` (generated only when `--symlink` or a selected tool has `skillsDir === null`) and aligned `specrule doctor` accordingly.
- Increased Vitest default `testTimeout` in `vitest.config.ts` from `15000`ms to `30000`ms to eliminate parallel CLI subprocess contention timeouts on Windows/CI.

## [0.5.6] - 2026-12-18

### Added (Personal Zero-Footprint Local Stealth Mode `--local`)
- Added `specrule init --local` / `specrule update --local` (`workflow.localOnly: true`): writes all SpecRule exclusions into `.git/info/exclude` (via `git rev-parse --git-path info/exclude` for worktree support) without modifying `.gitignore` or any Git-tracked file.
- Routed Claude Code instructions and hooks to `CLAUDE.local.md` and `.claude/settings.local.json` when team files are Git-tracked, with full `specrule doctor` and `specrule uninstall` support.

## [0.5.5] - 2026-12-18

### Added (DeepSeek Harness `dsh` & Pi Coding Agent `pi` Adapters)
- Added native adapters for **DeepSeek Harness (`dsh`)** and **Pi Coding Agent (`pi`)**, bringing total supported AI coding tools to **24** (4 verified flagship/universal + 20 community adapters).

## [0.5.4] - 2026-12-18

### Added (Zero-Command Natural Dialogue & Full Single-Language Consistency)
- Added **Zero-Command Natural Dialogue (Autopilot)** guidance across protocol, managed blocks, and bundled skills so users never need to type `specrule` or `/sr:*` commands manually.
- Enforced **Single-Language Consistency** (`zh-CN` / `en` / `auto`) across dialogue, UI progress steps (`Steps`/`Todo`), live status summaries, tool/command summaries, flow banners, and specs/proposals.
- Self-hosted SpecRule inside its own repository with living specs (`spec-engine`, `tool-adapters`) and bound contract tests.

## [0.5.3] - 2026-12-18

### Fixed (Duplicate `[Sn]` Guard & Internal Untracked Filter)
- Added `DUPLICATE_SCENARIO_ID` validation error in `src/core/validator.ts` to block duplicate `[S1]`/`[S2]` scenario tags within the same capability spec.
- Filtered `specrule/` internal paths (including `.probes/`) out of `review-planner.ts` `untrackedFiles` and `.review-brief.md`, clarified two-tier security failure-class probe rules in `spec-reviewer-prompt.md`, and raised `maxIdleExtensions` in `tests/verify-and-diff.test.ts` for fast POSIX CI runners.

## [0.5.2] - 2026-12-18

### Fixed (Roundtable v11 Hardening — 10 Deterministic Gate Fixes)
- Enforced full-mode TDD RED conservation and incomplete `tasks.md` pre-check in `src/commands/finish.ts` before writing review PASS, plus `specHash` verification and `spec-gap` adjudication support on `strict` probes.
- Hardened `src/core/probe-runner.ts` (`[BOM]` prose tolerance, Chinese `不变量` recognition, effective code line counting, Python/Go prod import checks), enforced `>=1 [Sn]` in quick `--close`, and raised `session-start.mjs` stale threshold to 60 minutes.

## [0.5.1] - 2026-12-18

### Fixed & Streamlined (Zero-Overhead SDD × TDD Calibration)
- **Hard/Soft `STRICT` Path Tiering + Purity Escape** (`src/core/review-planner.ts`): Separated hard security/auth/crypto/migration paths from soft financial/billing paths (`billing`, `payment`, `checkout`, `refund`). Pure in-memory calculations (e.g. `src/billing.ts`) stay `standard` while async I/O, auth, concurrency, or persistence combinations (e.g. `src/payments/refund-api.ts`) remain `strict`. Removed standalone `sizeFloor` strict escalation and narrowed `STRICT_CONTENT_REGEX`.
- **Single-Command `specrule finish <id>`** (`src/commands/finish.ts`): Verifies, auto-skips redundant `SECOND-PASS` on clean `light`/`standard` changes (0 findings), records host review, and archives in 1 command; stops immediately at the first failure or `strict` blind probe gate.
- **Zero-Loop `quick` Mode** (`src/commands/verify.ts`, `src/commands/new.ts`): Removed mandatory `--red` and static heuristic exit-2 loops in `quick` mode; `quick --close` hard-checks only explicit `[S1]`/`[S2]` mapping and non-placeholder `Invariant` (listing all gaps in one shot), makes `--notes` optional with auto-summary, and drops the generic filler blacklist.
- **CLI-Enforced Blind Probe Hard Caps & Adjudication** (`src/core/probe-runner.ts`, `src/commands/review.ts`): Enforces `<=1` probe file, `<=4` cases, `<=12` assertions, `<=150` lines (`PROBE_TOO_LARGE`), declared `[Sn]`/`Invariant` tag checks (`PROBE_TAG_UNSPECIFIED`), 60s kill, max 2 attempts per code fingerprint, immediate stop on fail, and explicit `--adjudicate-probe spec-gap --probe-note "..."` auditing.
- **Stale Change Recovery (`specrule abandon <id>`)** (`src/commands/abandon.ts`, `hooks/session-start.mjs`): Moves timed-out or superseded changes into `specrule/changes/abandoned/` and surfaces `STALE_CHANGE` warnings so old timeouts never cascade into new sessions.
- **Normalized RED Assertion Stream Conservation** (`src/core/red-receipt.ts`): Matches normalized assertion token streams by test title (comment/whitespace resilient) and accepts bare test file paths via `--test`.
- **Lean Docs & `<=40`-Line Router Skill** (`skills/specrule-using/SKILL.md`, `src/core/validator.ts`): Made `tasks.md` optional (`specrule new --no-tasks`) and inlined complete command routing so agents never waste turns reading 5 sub-SKILL files.

## [0.5.0] - 2026-12-17

### Added & Overhauled (Pure SDD × TDD Deterministic Causal Loop)
- **Mechanically Verifiable TDD `RED` Receipt (`src/core/red-receipt.ts`, `specrule verify <id> --red`)**:
  - Records a tamper-evident `.red-receipt.json` before production implementation, classifying real assertion failures (`strong`), legitimate missing-module compile failures (`weak`), and rejecting passing runs, syntax errors, zero-test runs, or `TODO`/`not implemented` fake assertions (`RED_RECEIPT_INVALID`).
  - Snapshots target test file SHA-256 and normalized per-test block bodies alongside a comment/whitespace-stripped production token fingerprint (`EMPTY_PROD_TREE` supported for pure greenfield TDD).
  - Mechanically verifies at GREEN `verify` that production source tokens meaningfully changed and every RED-recorded test block is preserved verbatim (allowing additive tests while invalidating deleted, skipped, or weakened RED blocks).
- **Zero-YAML Explicit `Scenario ↔ Test` Traceability & Diff-to-Test 3-Line X-Ray (`src/core/traceability.ts`, `src/core/validator.ts`)**:
  - Millisecond cross-language source scan (JS/TS, Python, Go, Rust) mapping explicit `[S1]` / `@spec S1` tags strictly on test declaration lines (or immediate preceding comments), rejecting `.skip`/`xit`/`t.Skip` declarations.
  - Added `MISSING_NEGATIVE_SCENARIO` warning in `validate --strict` when delta specs only cover happy paths, and updated scaffold templates to include `[S1]` happy + `[S2]` negative/boundary + `### Invariant:` out of the box.
  - Added deterministic 3-line **Diff-to-Test X-Ray** (changed exports referenced in tests, added `throw`/guard lines vs negative assertions, test additions/deletions/shrinkage) echoed in `verify` and `.review-brief.md`.
- **`quick` Mode Pure SDD+TDD Floor (`src/core/templates.ts`, `src/core/review-planner.ts`, `src/commands/verify.ts`)**:
  - `specrule new <id> --mode quick` now scaffolds `.specrule.yaml` + a concise 10-line micro `spec.md` (`Goal`, `[S1]` happy, `[S2]` negative/boundary, `Invariant`) while keeping `proposal.md`/`design.md`/`tasks.md` omitted.
  - Added dual path + diff behavior-domain detection (`parsing-boundary`, `numeric`, `auth`, `concurrency`) with domain failure-class checklists.
  - Upgraded `verify --close` with non-generic `--notes` enforcement (`>=15` chars, rejecting `"ok"`/`"done"`) and a one-time **exit code `2`** boundary/traceability check whenever micro-spec `[S1]`/`[S2]` mappings or negative boundary tests are missing (fixing `CSV7`-class silent skips without adding subagent overhead).
- **Executable Living-Spec Contracts (2A) & 4-Point Proactive Invariant Injection (`src/core/spec-index.ts`, `hooks/session-start.mjs`, `src/commands/new.ts`)**:
  - `archive` and `sync` automatically record bound `contractTests` with case-count baselines into `specrule/spec-index.json` (and parse explicit `<!-- specrule-contracts: ... -->` / `## Contracts` bindings).
  - `verify` and `archive` enforce `CONTRACT_TEST_SHRINK` if any historical bound contract test is deleted or reduced below baseline.
  - Automatically injects top matched living-spec `Invariant`s into `session-start`, `specrule new`, `specrule verify`, and `.review-brief.md`.
- **CLI First-Class `specrule probe <id>` (`src/core/probe-runner.ts`, `src/commands/probe.ts`, `src/core/change-manager.ts`)**:
  - Runs isolated `.probes/__sr_probe_*.test.*` files (`<=60s`, auto-generating ephemeral probe-only Vitest config when needed), statically forbids `tests/` imports, enforces anti-empty checks (`>=2` cases, `>=2` real assertions, public API import, no tautology-only files), verifies production fingerprint unchanged before/after execution, and writes `.probes/receipt.json` + `.specrule.yaml` + `evidence.md`.
  - `specrule review --tier strict --stage2 pass` with `--reviewer subagent` now hard-enforces a fresh matching probe receipt (`PROBE_EVIDENCE_REQUIRED`).
  - Added `specrule probe <id> --promote` to graduate bug-catching probes into permanent `tests/` regression suites.

## [0.4.0] - 2026-12-17

### Added & Overhauled (Zero-Ceremony Turn Reduction + Living Spec Radar + Strict Adversarial Probes)
- **Ultra-Fast `quick` Mode & Single-Command Closure (`specrule verify <id> --close --notes "<summary>"`)**:
  - `specrule new <id> --mode quick` now scaffolds ONLY `.specrule.yaml` (omitting boilerplate `proposal.md`, `tasks.md`, `evidence.md`, which `validate --strict`, `status`, and `archive` tolerate cleanly in `quick` mode).
  - New `specrule verify <id> --close --notes "<summary>"` atomically runs verification + records light Stage 2 review + archives `--skip-specs` + emits the final 3-line Flow Banner in ONE CLI command (idempotent if already archived).
  - **Fail-Closed Exit-4 Risk Escalation (`QUICK_ESCALATION_REQUIRED`)**: If `verify --close` detects `QUICK_RISK_EXCEEDED` or `QUICK_FORBIDDEN_PATH`, it hard-rejects closure with **exit code `4`**, automatically upgrades `.specrule.yaml` to `mode: full`, scaffolds missing full-mode artifacts, and pre-writes `.review-brief.md`.
- **Active Living Spec Radar (`specrule context [paths...] [--json]` & `specrule/spec-index.json`)**:
  - New `src/core/spec-index.ts` and `src/commands/context.ts` automatically index touched production paths, git renames (`-M` aliases), directory prefixes, requirement invariants, and the latest `<=3` change decisions into `specrule/spec-index.json` (excluded from workspace `codeFingerprint`) on every `archive` and `sync`.
  - `specrule context [paths...]` outputs a bounded `<=80`-line radar of matched living specs (also matching pre-existing specs by module/symbol), invariants, recent decisions, and active change overlaps.
  - `specrule verify` emits non-blocking `UNCOVERED_SPEC_REQUIREMENT` hints whenever changed production files hit an indexed living spec not covered by the active change.
- **Risk-Calibrated Review Tiers, Auto-Written `.review-brief.md`, & `strict` Executable Adversarial Probes (`src/core/review-planner.ts`, `skills/specrule-review/`)**:
  - Removed the `scenarioCount >= 6` tier escalation penalty completely so thorough specs are never punished.
  - Passing `specrule verify <id>` now auto-writes `specrule/changes/<id>/.review-brief.md` (excluded from fingerprints; eliminates redundant `--plan --brief` CLI round-trips).
  - **`standard` tier** now executes in-session Stage 1 + adversarial `SECOND-PASS` (`in-session-second-pass`, `--reviewer host`) with ZERO cold-start subagent overhead.
  - **`strict` tier** (high-risk domains `auth/security/crypto/migration/payment/refund/shell` or `>=700` prod lines AND `>=5` prod files) now dispatches **1 fresh blind subagent** (`single-blind-probe-subagent`) with anti-anchoring (`design.md` excluded) that writes and executes **2–3 adversarial probe tests** under `specrule/changes/<id>/.probes/__sr_probe_*.test.*` (`<=60s`, auto-cleaned by `archive`).
- **Bounded Post-Review Fix Re-Bind (`specrule verify <id> --refresh-review`)**:
  - CLI-enforced 6-gate refresh for small non-`strict` post-review `IMPORTANT` fixes (`prior PASS`, `refreshCount < 1`, non-`strict` tier/risk, `<=2` changed prod files & `<=40` changed prod lines since review snapshot, zero strict risk hits, zero deleted/shrunk tests).
- **Lean `full` Mode, Module-Batched TDD, Compact `<=12`-Line Phase Cards & Inline Flow Banners**:
  - Made `design.md` optional in `full` mode (not pre-scaffolded by default; compact `## Design` inside `proposal.md` passes `--strict` with zero warnings).
  - Compressed `specrule phase --brief` Phase Cards to `<=12` lines (prioritizing untracked production files first) and explicitly banned unnecessary `SKILL.md` reads in `quick` mode.
  - Updated `specrule-execute` / `specrule-tdd` to **Module-Batched TDD** (1–3 cohesive module groups, zero artificial test caps).
  - Emitted the canonical 3-line Flow Banner inline at the end of non-`--json` `new`, `verify`, `review`, and `archive` commands (preserving pure `--json` stdout), and made `archive` auto-run silent `validate --all` automatically.

## [0.3.1] - 2026-12-17

### Improved & Hardened (Driven by 5-Model / 30-Arm Benchmark & 3-Way Roundtable)
- **Eliminate Blind Review Tail Timeouts (`src/core/review-planner.ts`, `skills/specrule-review/references/*.md`)**:
  - Upgraded `buildReviewBrief()` default budget to `<=250` lines and **inlined bounded `-U3` production diffs plus short untracked production file previews**, prioritizing production code and listing any truncated/omitted files explicitly (`truncatedFiles: string[]`, `"MUST read directly"`).
  - Hardened both blind reviewer prompt templates (`spec-reviewer-prompt.md`, `quality-reviewer-prompt.md`) to **prohibit `git status/diff/log` and test/lint/build commands** and cap blind reviewers at **`<=2` tool turns** (1 parallel read batch for missing/truncated files + verdict).
  - Calibrated `STRICT_PATH_REGEX` (`1A`): moved domain-general `ledger|wallet` to `STANDARD_PATH_REGEX` (`standard` Mode C single blind review), while keeping `auth|oauth|jwt|rbac|permission|security|crypto|secret|migration|payment|billing|checkout|refund`, `STRICT_CONTENT_REGEX`, `workflow.riskGlobs`, and `>=400`-line diffs strictly guarded under `strict` (Mode A serial dual blind review).
- **Close Autonomous `--defer-approved` Self-Approval Bypass (`src/commands/review.ts`, `src/core/change-manager.ts`, `skills/specrule-review/SKILL.md`)**:
  - Reject `--defer-approved` when `--defer` is empty (`REVIEW_DEFER_APPROVAL_REQUIRED`).
  - Fail closed in non-TTY CLI sessions when `--defer-approved` is passed (requires interactive TTY or explicit human env approval without leaking the env var name in error text), and removed `--defer-approved` from agent-facing copy-paste examples.
- **Cut `quick`-Mode & Startup Round-Trips Without Losing Risk Gates (`src/commands/verify.ts`, `src/commands/new.ts`, `src/core/phase-brief.ts`, `skills/specrule-using/SKILL.md`)**:
  - Passing `specrule verify <id>` now prints a single-source `Next Review Tier` summary (including full verbatim `QUICK_RISK_EXCEEDED` / `QUICK_FORBIDDEN_PATH` warnings and the exact next `specrule review` command), letting clean `quick + light` changes skip a redundant `--plan` round-trip.
  - `specrule new <id>` now automatically echoes the single-screen Phase Card right after scaffolding files.
  - Reinforced single-batch `IMPORTANT` fix + single final `specrule verify` discipline to prevent multi-verify post-review loops.

## [0.3.0] - 2026-12-17

### Added (3-Way Swarm Roundtable `v0.3.0` Architecture & Speed Milestone)
- **Single-Screen Phase Card (`specrule phase [change-id] --brief` / `--json`)**:
  - New `src/core/phase-brief.ts` and `src/commands/phase.ts` deliver an instant `<=30`-line localized (`zh-CN` / `en`) phase card tailored to the active change's exact phase (`explore` / `propose` / `execute` / `verify` / `review` / `archive`) — listing batch files to parallel-read, living specs, untracked files, phase-specific Iron Laws, and exact next CLI commands so high-latency models avoid burning 5–8 sequential turns reading full `SKILL.md` files.
- **Structured Review Deferrals (`--defer <item>` repeatable + `--defer-approved`)**:
  - Added `REVIEW_DEFER_BLOCKING` and `REVIEW_DEFER_APPROVAL_REQUIRED` error codes (`src/core/errors.ts`) and `deferred` / `deferApproved` fields on `ChangeReviewRecord` (`src/types.ts`).
  - Strictly rejects `CRITICAL` / `BLOCKING` tags inside `--defer` without ever regex-scanning free-text `--notes`, persists deferred items into `.specrule.yaml` and `evidence.md`, warns on unapproved deferrals (`1..3` items + at archive time), and requires explicit `--defer-approved` sign-off when `>3` items are deferred.
- **Bounded Single-Packet Review Brief (`specrule review <change-id> --plan --brief`)**:
  - New `buildReviewBrief()` (`src/core/review-planner.ts`) outputs a `<=200`-line structured review packet combining tier/risk summary, tracked diff stats, production hunk headers, untracked files with line counts, delta spec requirement/scenario outlines, and an explicit `truncated` indicator.
- **Dual Fingerprint Split (`codeFingerprint` vs `artifactsFingerprint`)**:
  - `computeWorkspaceFingerprint()` (`src/core/fingerprint.ts`) now excludes `specrule/changes/**` (while continuing to hash all source/test files including Unicode/Chinese paths, `specrule/config.yaml`, `specrule/specs/**`, and `verification.inputs`), eliminating false `verify` staleness when editing change documentation.
  - Added `computeArtifactsFingerprint(projectRoot, changeId)` hashing `proposal.md`, `design.md`, and delta `specs/**/*.md` and bound it to `meta.review.artifactsFingerprint` alongside `codeFingerprint`, so editing change specs after review properly stales `review` (`REVIEW_STALE`) without falsely staling `verify`.
- **O(N) Cross-Change Conflict Indexing & Shared Fingerprint Reuse (`src/core/validator.ts`)**:
  - Added `buildCrossChangeConflictIndex()` and `precomputedConflicts` / `precomputedFingerprint` options so `validateAll()` and `doctor` scan active changes in O(N) instead of O(N²) and compute the workspace fingerprint at most once.
- **Adapter Orphan Cleanup & Deep SHA-256 Health Checks (`src/adapters/installer.ts`, `src/commands/doctor.ts`)**:
  - `installToolAdapters()` (`specrule update`) and `uninstallToolAdapters()` now prune orphaned `specrule-*` skill directories and stale reference files across `.agents/skills/` and tool adapters while strictly preserving non-`specrule-*` user skills.
  - `specrule doctor` now performs normalized SHA-256 content-hash comparisons of installed `SKILL.md` + `references/*` against bundled skills and flags missing, content-drifted, or orphaned `specrule-*` skill directories.

## [0.2.7] - 2026-12-17

### Security & Guardrails (Full-Picture 3-Way Roundtable Refinements)
- **Close `quick`-Mode Risk Bypass (`src/core/review-planner.ts`)**: `quick` mode no longer overwrites `riskFloor` to `light` — touching high-risk domains (`auth`/`payment` → `strict`, `currency`/rounding → `standard`) or forbidden manifest/workflow paths (`>= standard`) now escalates `computedTier` automatically, emits `QUICK_RISK_EXCEEDED`, and enforces `REVIEW_TIER_DOWNGRADE`.
- **Fix Windows PowerShell 5.1 Syntax Error (`skills/specrule-propose/SKILL.md`)**: Replaced `validate && diff` (invalid in PowerShell 5.1) with shell-agnostic separate commands, and clarified parallel authoring happens after `specrule new` + parallel-reading existing living specs.
- **Tighten Anti-Regression Guardrails Across Skills & Prompts**:
  - `skills/specrule-explore/SKILL.md`: Fast-Track Explore now explicitly mandates 1 read-only runtime probe (`node -e`) on bugfixes and numeric/date/encoding/concurrency boundaries (explicitly permitted by HARD GATE) plus mode/approach declaration.
  - `skills/specrule-review/SKILL.md` & `references/{spec,quality}-reviewer-prompt.md`: Added objective `CRITICAL / BLOCKING` criterion (any violated `Scenario`, wrong output, rounding/persistence/state-machine/permission defect cannot be downgraded to `IMPORTANT`), required batching all `IMPORTANT` fixes before a single `specrule verify`, and instructed blind reviewers to read all inputs in one parallel batch.
  - `skills/specrule-using/SKILL.md` & `skills/specrule-execute/SKILL.md`: Added context-compaction exception for skill re-reading, bounded TDD slices to one top-level `tasks.md` group (`<=1` test file) with per-test RED failure reason verification, and unified completion gate wording.

## [0.2.6] - 2026-12-17

### Improved (Cross-Model Full-Mode Latency Optimization — Zero CLI Breaking Changes)
- **Eliminate Blind Review Nit Loops (`skills/specrule-review/SKILL.md`, `references/{spec,quality}-reviewer-prompt.md`)**:
  - Capped blind reviewer subagent re-dispatches to **`CRITICAL / BLOCKING` findings only (max 1 blind re-review pass)**; escalate to the user if blocking issues remain.
  - Clarified `IMPORTANT` findings as non-blocking (remove the `"Fix now"` prompt trigger that caused 2–3 redundant subagent loops): fix in-session + run `specrule verify` + host diff check (NO extra blind subagent round), and record every `IMPORTANT` disposition structurally in `specrule review --notes` (`FIXED:` / `DEFERRED:`) to prevent silent corner-cutting without adding extra ledger files.
- **Cut Full-Mode Round-Trip Turns for Slower/Proxy Models (`skills/specrule-{using,explore,propose,execute}/SKILL.md`)**:
  - Added **Batch Skill Loading** (read phase skills in one parallel batch; never re-read loaded skills in-session).
  - Added **Fast-Track Explore** when user requirements are already explicit and unambiguous (1 parallel grounded read batch straight into `specrule-propose`).
  - Added **Parallel Artifact Authoring** in `specrule-propose` (write `proposal.md`, `design.md`, delta `specs/`, and `tasks.md` in one parallel batch + combined `validate --strict && diff`).
  - Clarified **Slice-Batched TDD** in `specrule-execute` (run targeted unit tests per slice; run full `specrule verify` once after all slices complete).

## [0.2.5] - 2026-12-17

### Added & Improved
- **Streaming Hang Detection & CPU Liveness Probing (`src/core/verifier.ts`, `src/core/process-monitor.ts`)**:
  - Replaced fixed blocking `spawnSync` wall-clock timeout with async streaming `spawn` (`stdio: ['ignore', 'pipe', 'pipe']`, continuous bounded tail draining to prevent pipe backpressure deadlocks and log OOM).
  - Introduced dual watchdogs: `verification.idleTimeoutMs` (default `300000ms` / 5 min, `0` disables) resets automatically on every stdout/stderr chunk so healthy 30-min–2-hour test suites never get falsely killed; optional `verification.maxTimeoutMs` (default `0` = unlimited) guards against infinite stdout spam loops. Legacy `verification.timeoutMs` and `--timeout` cleanly map to `maxTimeoutMs`.
  - **Zero-False-Positive CPU Probe**: Before declaring a silent command hung (e.g., silent `tsc`, `cargo build`, or buffered `pytest`), SpecRule samples full process-tree CPU delta (Linux `/proc`, macOS `ps`, Windows CIM `UserModeTime + KernelModeTime`); if actively using CPU, it emits a live heartbeat and extends wait automatically instead of false-killing.
  - **Graceful Process-Tree Cleanup & Diagnostics**: Terminates the full process tree (POSIX `-pid` `SIGTERM` → `SIGKILL`; Windows `taskkill /PID /T` → `/T /F`), distinguishes exit codes `124` (`HUNG: IDLE_TIMEOUT`), `125` (`MAX_TIMEOUT`), `3` (`UNTRUSTED`), and `1` (`FAIL`), and records actionable diagnostic hints into `evidence.md` without breaking canonical `PASS`/`FAIL` parsing.

### Breaking (Programmatic API)
- `verifyChange()` in `src/core/verifier.ts` is now `async` and returns `Promise<VerifyChangeResult>`.

## [0.2.4] - 2026-12-16

### Fixed (Driven by Multi-Scenario v0.2.3 A/B Benchmark)
- **Stop Penalizing Thorough Delta Specs (`src/core/review-planner.ts`)**: Removed `scenarioCount >= 8` from `strict` tier escalation (which accidentally forced 2-file / 198-line low-risk features into serial 2-subagent review); thorough multi-scenario specs (`>= 6` scenarios) now cleanly map to **`standard` (Mode C — single fresh blind subagent)**, reserving `strict` (Mode A) for `>= 400` changed production lines, high-risk domains, or explicit `--strict`.
- **Clean Phase Transitions (`src/core/templates.ts`, `skills/specrule-propose/SKILL.md`)**: Removed `verify` / `review` meta-steps and manual baseline logging from the scaffolded `tasks.md` template so `specrule status` transitions cleanly from `execute` → `verify` → `review` → `archive` as soon as implementation & test tasks are 100% checked.

## [0.2.3] - 2026-12-16

### Security & Hard Gates
- **Unforgeable Review Gate**: Removed unverified text-marker fallback in `evaluateReviewStatus()`; review verdicts are now strictly fingerprint-bound in `.specrule.yaml` and managed-block replaced in `evidence.md` so prior `PASS` logs can never override a newer `FAIL`.
- **Stage 1 Ordering Guard**: Blocked `full`-mode changes from recording `--stage2 pass` (or `--no-stage1`) before Stage 1 passes on the current workspace fingerprint.
- **Hardened Verification Command Trust Gate**:
  - Non-TTY / AI agent / `--json` verification against untrusted repository commands now fails closed with exit code `3` and structured fix instructions (`specrule verify <id> --trust`).
  - Removed `--yes` silent trust bypass from `specrule verify` and removed silent auto-trust from `specrule init` (interactive TTY prompts `[y/N]` defaulting to `N`).
  - Bound trust digests in `src/core/trust.ts` to canonicalized `package.json#scripts` (blocking indirect script tampering) and removed shared `os.tmpdir()` trust-store fallback.

### Added
- **CLI-Tiered Review Planning (`specrule review <id> --plan`)**:
  - Deterministically computes `light` / `standard` / `strict` review tiers via `tier = max(riskFloor, sizeFloor)` using `git diff --numstat` **plus untracked TDD files**, custom `workflow.riskGlobs`, and concise output budgets (`<=40/60/80` lines).
  - Converged blind review to two modes: **Mode C** (1 fresh blind subagent with Stage 1 hard-stop before Stage 2 for `standard`) and **Mode A** (2 serial fresh blind subagents for `strict`). Removed confirmation-bias anchor from `quality-reviewer-prompt.md`, included untracked files in reviewer prompts, and prohibited redundant test re-runs inside blind reviewers.
  - Added `--tier`, `--override-tier`, `--reviewer`, `--allow-degraded`, and `--no-stage1` flags with honest single-context host degradation tracking (`degraded: true` + yellow `status` indicator).
- **One-Way Quick-to-Full Upgrade (`specrule mode <id> full`) & Quick Mode Closure**:
  - `quick` changes now close cleanly without `--force` via light Stage 2 self-review (`specrule review <id> --tier light --no-stage1 --stage2 pass --notes "..."`) and `specrule archive <id> --skip-specs`.

### Fixed
- `archive` now validates with `{ strict: true }`, blocking template placeholders from leaking into permanent Living Specs (with audit logging when `--force` is used).
- Zero-command `specrule verify` now unconditionally clears prior `verifiedFingerprint` metadata and marks prior evidence failed instead of leaving stale green status.
- `hooks/session-start.mjs` and `hooks/pre-tool-guard.mjs` now compare `config.yaml` vs `protocol.json` mtimes and read live `config.yaml` immediately after manual edits.
- `detectProjectVerificationCommands` now preserves both `lint` and `typecheck` scripts (`npm run lint && npm run typecheck`) instead of silently dropping `typecheck`.
- `specrule status --banner` now skips unnecessary `validateChange()` recomputation, and `.specrule.yaml` / `evidence.md` writes use atomic temp+rename helper (`src/core/atomic-fs.ts`).
- Resolved cross-skill contradictions in `specrule-using`, `specrule-propose`, and `specrule-execute` (scale-gated subagent execution, baseline handling, and `/sr:debug` listing).

## [0.2.2] - 2026-12-16

### Improved
- **Calibrated Workflow Speed Without Losing Governance (Driven by Real A/B Eval)**:
  - Added anti-bloat conciseness guidance in `skills/specrule-propose/SKILL.md` (target ~40–60 lines for `proposal.md`, ~50–80 lines for `design.md`, and 4–8 cohesive TDD task groups instead of overly fragmented micro-steps, while preserving every behavioral scenario).
  - Upgraded `skills/specrule-review/SKILL.md` to **Risk- & Scale-Tiered Two-Stage Review**: high-risk domains (auth/security, pricing/payments, persistence, concurrency, public API) or changes > 3 files / > 250 lines enforce independent fresh-context subagent blind review (Tier A), while localized low-risk edits use a fast structured single-pass two-stage review (Tier B).
  - Clarified `full` vs `quick` selection in `skills/specrule-using/SKILL.md` by behavioral contract impact rather than file count alone, protecting Living Specs accuracy on single-file business logic changes.
- **Documentation**:
  - Made Simplified Chinese the default `README.md` (with `README_en.md` for English) and added a concise one-sentence project introduction.

## [0.2.1] - 2026-12-16

### Added
- **Direct GitHub Distribution (Zero npm Registry Dependency)**:
  - Added guarded `prepare` script in `package.json` so `npx github:GodKillerIsVery666/SpecRule init` and `npm install -g github:GodKillerIsVery666/SpecRule` build cleanly on install.
  - Updated `.github/workflows/release.yml` to build and attach prebuilt `specrule.tgz` and `specrule-<version>.tgz` tarballs to every GitHub Release for instant, zero-compile installation (`npm install -g https://github.com/GodKillerIsVery666/SpecRule/releases/latest/download/specrule.tgz`).
  - Updated `README.md` and `README_zh.md` Quick Start sections with verified GitHub Release and `npx github:...` installation commands.

## [0.2.0] - 2026-12-16

### Added
- **Independent Subagent Prompt Templates (`skills/*/references/`)**:
  - Added `skills/specrule-execute/references/implementer-prompt.md` and `skills/specrule-review/references/{spec,quality}-reviewer-prompt.md` with parent-injected language directives and full recursive syncing across all tool adapters.
- **Deterministic Chat-UI Flow Prompting & Single-Source Protocol**:
  - Added `src/core/protocol.ts` and generated `specrule/protocol.json` so hooks, rules, instruction blocks, and commands share one canonical definition without regex YAML parsing.
  - Added `specrule status [id] --banner` generating a zero-drift 3-line Chat-UI flow banner (`zh-CN` / `en`) controlled by `workflow.autoPromptFlow`.
  - Streamlined `SessionStart` hook into a compact `<250 token` dynamic state card.
- **OpenSpec-Inspired Mid-Flight Sync & Lightweight Extensibility**:
  - Added idempotent `specrule sync <change-id>` (plus `/sr:sync`) for promoting stable Delta Specs mid-flight while keeping the active change open and cleanly archivable afterward.
  - Added `workflow.extraArtifacts` custom artifact rules, write-path `CROSS_CHANGE_CONFLICT` detection, and post-hoc Single-Source-of-Truth competing directory audits (`docs/plans/`, `docs/superplans/`, `openspec/changes/`).
- **Two-Stage Review Gate (`specrule review`)**:
  - Added `specrule review <change-id> --stage1 <pass|fail> --stage2 <pass|fail>` binding review verdicts to the current workspace fingerprint and enforcing `workflow.requireTwoStageReview` on archive.
- **Auto-Detected Verification Commands & Trust Gate**:
  - `specrule init` automatically detects `test`, `lint`/`typecheck`, and `build` commands across Node.js, Python, Rust, and Go manifests (including polyglot repositories).
  - `specrule verify` prompts interactively before running untrusted/modified repository verification commands (with `--trust` / `-y` for CI/automation).
- **Global Visual Dashboard (`specrule view`) & Adapter Hygiene**:
  - Added `specrule view [--html [file]] [--json]` providing a zero-dependency terminal progress dashboard and an offline single-file HTML overview of living specs, active changes, progress bars, and conflicts.
  - Added `--gitignore-adapters` on `init`/`update` (with non-destructive `# SPECRULE:ADAPTERS:START/END` markers automatically stripped on `uninstall`) and honest `verified` / `community` maturity badges on all 22 adapters.
  - Upgraded `src/core/fingerprint.ts` with cross-process OS temp-dir `size + mtime` disk caching (zero repository clutter).

### Fixed & Hardened
- **Content-Tree Workspace Fingerprinting (`src/core/fingerprint.ts`)**:
  - Replaced HEAD/status-code hashing with `git -c core.quotepath=false ls-files -co --exclude-standard -z` content-tree hashing (plus deterministic non-Git fallback, `size+mtime` cache, `specrule/specs/` & `config.yaml` coverage, and `verification.inputs` support). `git add`, `git commit`, and checking off `tasks.md` no longer cause false stale invalidations, while Unicode/Chinese paths are tracked accurately.
- **Hardened Verification & Archive Gates**:
  - `specrule verify` now enforces a configurable per-command timeout (default `120000ms`), rejects zero-command runs as `NO_COMMANDS_CONFIGURED` instead of fake-green, and records authoritative fingerprints in `.specrule.yaml`.
  - `specrule archive` enforces fresh verified evidence (blocking manual unverified fallbacks unless `--force`), backs up living specs to `specrule/.backup/`, writes atomically via temp+rename, and rolls back automatically on rename failure.
- **Hook & Adapter Hardening**:
  - Upgraded `pre-tool-guard.mjs` with `guardMode: off | warn | block`, localized messages, fail-closed error handling in `block` mode, and automatic hook unregistration when `off`.
  - Fixed `RENAMED` delta merges to preserve Chinese `### 需求:` prefixes, removed Claude-only `$ARGUMENTS` from non-Claude command templates, prevented `detectToolsInWorkspace()` self-contamination, and wired `pretest` build into `npm test`.

## [0.1.0] - 2026-12-16

### Added
- **Unified Spec-Driven × Disciplined Execution Core Engine**:
  - Deterministic Living Spec & Delta Spec (`ADDED` / `MODIFIED` / `REMOVED` / `RENAMED`) parser and merger supporting both English (`### Requirement:`, `#### Scenario:`) and Chinese (`### 需求:`, `#### 场景:`) headings.
  - Workflow profiles (`full` vs `quick` mode) eliminating ceremony bloat for small bug fixes.
  - `specrule verify <change-id>` deterministic verification runner executing configured `test`, `lint`, and `build` commands and appending timestamped evidence to `evidence.md`.
  - `specrule diff <change-id>` colored line-level Unified Diff preview before merging Delta Specs into `specrule/specs/`.
  - `specrule uninstall` non-destructive cleanup removing SpecRule adapters and managed blocks without touching user rules or business specs.
  - `specrule migrate-openspec` non-destructive importer for existing `openspec/` repositories.
- **10 Cohesive, Conflict-Free Agent Skills (`skills/specrule-*/SKILL.md`)**:
  - `specrule-using`, `specrule-explore`, `specrule-propose`, `specrule-execute`, `specrule-tdd`, `specrule-debug`, `specrule-worktree`, `specrule-verify`, `specrule-review`, `specrule-archive`.
  - Dual-Layer Language Protocol (English procedural logic core + configurable `zh-CN` / `en` / `auto` output).
- **Cross-Platform Hooks & Native Plugin Manifests**:
  - Cross-platform Node.js `SessionStart` bootstrap hook and `PreToolUse` conflicting-plan guard hook (Windows / macOS / Linux).
  - Native Claude Code plugin & marketplace manifests (`.claude-plugin/plugin.json`, `.claude-plugin/marketplace.json`) and Antigravity plugin manifests (`plugin.json`, `hooks.json`, `rules/AGENTS.md`).
- **22 AI Coding Tool Adapters**:
  - Tier 1 Flagship: Claude Code, OpenAI Codex CLI, Antigravity.
  - Tier 2 Global Mainstream: OpenCode, Devin, GitHub Copilot, Cursor, Windsurf, Gemini CLI, Cline, Roo Code, Amp.
  - Tier 3 ZCode & Chinese Agents: ZCode, Trae, Qoder, CodeBuddy, Qwen Code, Kimi Code CLI, Tongyi Lingma, Baidu Comate, iFlow CLI, plus Universal Open Standard.
- **Bilingual CLI (`en` / `zh-CN`), Docs, and Examples (`examples/`)**.
