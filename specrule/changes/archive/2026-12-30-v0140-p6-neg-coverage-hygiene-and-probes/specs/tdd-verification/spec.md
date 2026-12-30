# Delta Spec: tdd-verification

## ADDED Requirements

### Requirement: Spoof-Resistant HTTP 4xx/5xx Negative Coverage, Verified 1-Hop Helpers & Clean Prod Diff
`computeDiffToTestAudit` in `src/core/traceability/diff-audit.ts` MUST pass `--no-ext-diff --no-textconv` on every `git diff` invocation and strip production comments/strings before counting `addedThrowOrGuardLines`. `countRustExtraNegativeAssertions` in `src/core/traceability/rust-neg-assert.ts` MUST reject Rust tautologies (`assert_eq!(Err(1), Err(1))`, `assert_ne!(Ok(1), Ok(2))`, `assert_eq!(400, 400)`, `assert_ne!(r.status, 200)`, `assert!(r.status == 400 || true)`). Multi-language negative coverage MUST recognize spoof-resistant HTTP 4xx/5xx status assertions (requiring BOTH a status context expression AND an HTTP 4xx/5xx literal or standard HTTP 4xx/5xx constant, never bare `400`) across Rust/JS/TS/Python/Go/Java/C#, plus verified same-file 1-hop helper calls (`helper(&r, 400)`) ONLY when the same file defines `helper` with a real status assertion on that parameter.

#### Scenario [S1]: Counts real HTTP 4xx/5xx negative assertions and verified 1-hop helpers while rejecting tautologies and unverified/bare spoofs
- **WHEN** Rust/JS/TS/Python/Go tests assert HTTP `400`/`405`/`500` or `StatusCode::BAD_REQUEST` directly or via a verified same-file helper (`fn assert_error_json(r: &Resp, status: u16) { assert_eq!(r.status, status); }`), contrasted against tautologies (`assert_eq!(Err(1), Err(1))`, `assert_ne!(Ok(1), Ok(2))`, `assert_eq!(400, 400)`, `assert_ne!(r.status, 200)`, `assert!(r.status == 400 || true)`), empty decoy helpers, bare `400`, and commented-out `// throw new Error()` in prod code
- **THEN** real HTTP 4xx/5xx assertions and verified helper calls increment `addedNegativeAssertions`, while tautologies, empty decoy helpers, bare `400`, and commented prod throws count as `0`

### Requirement: Advisory Read-Only Near-Duplicate Invariant Hygiene Check
`inspectLivingSpecsHygiene` in `src/commands/doctor-spec-index.ts` MUST detect conservative near-duplicate invariants within a living spec (exact match after stripping repeated trailing parenthetical notes `(...)`/`（...）` and terminal punctuation, OR exact `;`/`；`-clause containment for invariants `>= 16` chars) and report `nearDuplicateInvariants` as a read-only `warn` advisory without ever auto-mutating living specs under `doctor --fix`.

#### Scenario [S2]: Flags near-duplicate invariants as read-only warn without false positives on distinct invariants
- **WHEN** a living spec contains two invariants differing only by trailing `（沿用既有活规范）。` or where a shorter `>=16`-char invariant's semicolon clauses are a strict subset of another invariant in the same spec
- **THEN** `inspectLivingSpecsHygiene` returns `status: 'warn'` with `nearDuplicateInvariants > 0` while distinct invariants remain `status: 'ok'` with `nearDuplicateInvariants === 0`

### Requirement: Strict `.probes/` Path Targeting in Probe Command Reuse Audit
`assertProbeCommandNotReusingOrdinaryTestCmd` in `src/core/probe-runner/static-audit.ts` MUST NOT allow raw `path.basename(p)` substring matches (`--testNamePattern=__sr_probe_...`, `pytest tests/__sr_probe.py`) to bypass ordinary test command reuse protection when `mountedCount === 0`; commands MUST explicitly target the change's `.probes` directory (or `cd` into `.probes` paired with a probe target).

#### Scenario [S3]: Blocks basename-only test filters and non-probes paths while permitting genuine `.probes/` commands
- **WHEN** `mountedCount === 0` and a probe command runs `npm test -- --testNamePattern=__sr_probe.test.ts` or `pytest tests/__sr_probe.py` against ordinary `testCommand`
- **THEN** `assertProbeCommandNotReusingOrdinaryTestCmd` throws `PROBE_INVALID`, while `npx vitest run specrule/changes/c1/.probes/__sr_probe.test.ts` and `cd specrule/changes/c1/.probes && pytest __sr_probe.py` succeed

### Requirement: Cargo Doc-Tests Zero-Test Alignment and `--workspace` Native Probe Bypass
`verifyCargoProbeExecution` in `src/core/probe-runner/rust-probe.ts` MUST cleanly handle stdout-only `Doc-tests` 0-test summary surplus in separated-stream alignment while staying fail-closed on non-zero/non-Doc-tests mismatches. `planRustProbeRunner` MUST bypass configured `cargo test --workspace` / `--all` commands when single-crate native `cargo test -p <pkg> --test <stem>` execution is available.

#### Scenario [S4]: Aligns stdout-only Doc-tests 0-test surplus fail-closed and prefers native single-crate runner over `--workspace`
- **WHEN** separated Cargo stdout includes a trailing `Doc-tests <crate>\nrunning 0 tests\ntest result: ok. 0 passed...` block not present in stderr (vs a non-Doc-tests surplus block), or `config.yaml` configures `probeCommand: "cargo test --workspace"` for a valid single workspace member
- **THEN** `verifyCargoProbeExecution` passes ONLY for the genuine Doc-tests 0-test surplus (still rejecting non-Doc-tests surplus and 0-test probes), and `planRustProbeRunner` selects `runnerKind: 'native'` with `-p <member> --test <stem>`

### Requirement: Same-Language-Family Alias Retention and Gate A Short-Circuit on Verify
`filterLegacyCapabilityAliases` and `isPlausibleRetiredPath` in `src/core/spec-index/store-sync.ts` MUST retain retired/migrated aliases within the same language family (`js/jsx/mjs/cjs/ts/tsx/mts/cts`, `py/pyi`, `c/h/cc/cpp/cxx/hh/hpp/hxx`) while continuing to drop cross-language illustrative prose paths. `verifyChange` in `src/core/verifier.ts` MUST short-circuit Gate B command execution whenever Gate A fails (`!validation.valid`), clearing any stale `verifiedFingerprint` and writing `Spec Validation: FAIL` evidence.

#### Scenario [S5]: Preserves JS->TS language-family aliases and skips Gate B when Gate A fails
- **WHEN** a capability migrates `src/auth.js` -> `src/auth.ts` alongside an illustrative prose path `src/Fake.java`, or `verifyChange` runs on a change with a Gate A spec validation error and a configured slow/marker test command
- **THEN** `src/auth.js` is retained as a valid alias while `src/Fake.java` is dropped, and `verifyChange` returns `allPassed: false` with `commands: []` without executing Gate B, clears `verifiedFingerprint`, and writes `Spec Validation: FAIL`

## Invariants
- 负向 HTTP 断言与 1-hop 辅助函数识别必须严格防伪：绝不计入裸 `400`、字面量永真式（`assert_eq!(400, 400)`/`assert_eq!(Err(1), Err(1))`）、弱反向 `!= 200` 或未在同文件函数体内真实断言状态码的空壳 helper。
- Gate A 失败短路 Gate B 必须同步清除 `.specrule.yaml` 中既有 `verifiedFingerprint` 并写入 `Spec Validation: FAIL` 证据，绝不可遗留陈旧假绿凭证。
