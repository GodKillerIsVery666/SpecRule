# Specification: tdd-traceability-and-probes

<!-- specrule-contracts: tests/v0124-real-world-battle-fixes.test.ts, tests/v0140-p6-neg-coverage-hygiene-and-probes.test.ts -->

## Requirements

### Requirement: Rust 虚拟工作区免审 RED 专项白名单与只读 `--no-fail-fast`
`specializeRustRed` MUST 在省略 `-p`/`--package` 时通过 `listSafeCargoWorkspaceMembers` 验证位于仓内非软链 Cargo 工作区成员 `tests/<stem>.rs` 或 `tests/<stem>/main.rs` 下的 `--test <stem>` / `--test=<stem>` 目标，并允许 `--` 之前的只读 `--no-fail-fast` 标志（不计入目标数量）；当 `-p`/`--package` 出现（无论在 `--test` 之前或之后）时，MUST 严格限定在该包目录内校验且不得与另一 `-p` 冲突。

#### Scenario [S1]: 虚拟工作区多成员 `--test` 与 `--no-fail-fast` 正向放行
- **GIVEN** 一个无根 `[package]`、含多个非软链成员 crate（`crates/a`、`crates/b`）的 Rust 虚拟工作区，基线命令为 `cargo test`
- **WHEN** 调用 `specializeRustRed` 校验 `cargo test --no-fail-fast --test alpha_tests --test=beta_sub` 与 `cargo test --test alpha_tests -p pkg-a`
- **THEN** 均返回 `matched: true` 且保留原参数透传给仓外系统 `cargo`

#### Scenario [S2]: 软链、排除成员、跨包错配、孤立 `--no-fail-fast` 与非法参数 fail-closed 拦截
- **GIVEN** 同一工作区另含 `exclude` 成员、仓外软链成员、软链 `tests/` 目录与软链测试文件
- **WHEN** 提交 `cargo test --no-fail-fast`（无目标）、`cargo test --test alpha_tests -- --no-fail-fast`、`cargo test --workspace --test alpha_tests`、`cargo test --test excluded_test`、`cargo test --test symlinked_test`、`cargo test --test beta_sub -p pkg-a`、`cargo test -p pkg-a --test beta_sub`、`cargo test -p pkg-a --test alpha_tests -p pkg-b`、`cargo test --test=`
- **THEN** 全部返回 `matched: false`（分别命中 `MISSING_FILTER_TARGET`/`DISALLOWED_FLAG`/`INVALID_TEST_TARGET`），绝不放行越界或软链逃逸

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

### Requirement: Tail-Only Cargo Doc-Tests Zero-Test Alignment
`verifyCargoProbeExecution` in `src/core/probe-runner/rust-probe.ts` MUST only mark `pendingDocTest` when `pendingRunning === null`, reset `pendingDocTest` on any non-Doc-tests target line or block completion, and in separated-stream alignment strip `isStdoutDocTest` zero-test blocks ONLY from the strict tail of `stdoutBlocks` (never filtering middle blocks so a 0-test probe interleaved with a passing doc-test cannot be disguised as PASS).

#### Scenario [S1]: Rejects mid-stream Doc-tests interleaving spoofs while still passing genuine trailing Doc-tests 0-test surplus
- **WHEN** Cargo separated stdout has `[smoke(1/1), Doc-tests header + probe(0/0), doc-test(1/1)]` vs `[smoke(1/1), probe(2/2), trailing Doc-tests(0/0)]`
- **THEN** the mid-stream spoof returns `ok: false` while the genuine trailing Doc-tests 0-test block returns `ok: true`

### Requirement: Sequential CWD-Tracked Per-Subcommand Probe Command Reuse Guard
`assertProbeCommandNotReusingOrdinaryTestCmd` in `src/core/probe-runner/static-audit.ts` MUST sequentially track `cwdState` (`root` | `changeDir` | `probesDir`) across `cd`/`chdir`/`pushd`/`set-location`/`sl` subcommands, collapse whitespace and unwrap `env`/`cross-env`/`cmd /c` wrappers when matching ordinary verification commands, remove whole-command early return on decoy non-test subcommands (such as `ls .../.probes`), validate every subcommand matching an ordinary command independently against `.probes/` targeting, and allow legitimate `cd specrule/changes/<id> && npx vitest run .probes`.

#### Scenario [S2]: Blocks decoy ls/cd-back/wrapper ordinary-command bypasses while permitting `cd specrule/changes/<id> && <runner> .probes`
- **WHEN** `mountedCount === 0` and probe commands execute `ls specrule/changes/c1/.probes && npm test`, `cd specrule/changes/c1/.probes && cd ../../../.. && node -e "/* __sr_probe_adv.test.ts */" && npm test`, `npm  test`, `env npm test`, `cmd /c npm test`, vs `cd specrule/changes/c1 && npx vitest run .probes`
- **THEN** all five bypasses throw `PROBE_INVALID`, while `cd specrule/changes/c1 && npx vitest run .probes` succeeds

### Requirement: Anti-Spoof HTTP Status Context & 1-Hop Helper Verification
`http-neg-assert.ts` MUST reject logical/negation/branch/arithmetic operators inside `isHttpStatusContextExpr` (and `not in` in Python `pyInRe`), require 1-hop helper verification to assert a distinct member/method status expression whose receiver is neither `paramName` nor a locally constructed dummy literal initialized from `paramName`, ignore dead `if false` / `if False:` branches, exclude `.method(` calls from free-function helper matching, and restrict supertest `.expect(4xx)` chaining strictly to JS/TS test files.

#### Scenario [S3]: Rejects Python `not in`/`not ==`, boolean/ternary tautologies, self-tautology/dummy/dead-branch helpers, and method/mock collisions
- **WHEN** tests run `assert resp.status_code not in (400, 404)`, `assert not resp.status_code == 400`, `assert True or resp.status_code == 400`, `expect(res.status || 400).toBe(400)`, `expect(res.status === 200 ? 400 : 400).toBe(400)`, `assert_eq!(if r.status == 200 { 400 } else { 400 }, 400);`, `fn spoof(status_code: u16) { assert_eq!(status_code, status_code); }`, `fn fake(expected: u16) { let d = Dummy { status: expected }; assert_eq!(d.status, expected); }`, `fn dead(r: &Resp, s: u16) { if false { assert_eq!(r.status, s); } }`, non-JS `mock.expect(400)`, or `res.status(400)` colliding with free `fn status(code: u16)`
- **THEN** all of the above count as `0`, while genuine `fn assert_error_json(r: &Resp, status: u16) { assert_eq!(r.status, status); }` calls with `400`/`405` still count accurately

### Requirement: Multi-Line Attribute Nesting and Spaced/Conditional Rust Skip Detection
`scanScenarioTraceability` in `src/core/traceability/scenario-scan.ts` MUST recognize `#[ ignore ]` (whitespace inside brackets) and `#[cfg_attr(..., ignore)]` in `SKIP_DECL_REGEX`, and MUST track `()`/`[]` bracket depth up to 16 lines forward after test attributes so trailing skip attributes after multi-line `#[allow(\n  dead_code\n)]` attributes are caught.

#### Scenario [S4]: Catches trailing `#[ignore]` after multi-line `#[allow(...)]`, spaced `#[ ignore ]`, and `#[cfg_attr(..., ignore)]`
- **WHEN** Rust tests place `#[ignore]` after a multi-line `#[allow(\n  dead_code\n)]`, or use `#[ ignore ]` or `#[cfg_attr(feature = "ci", ignore)]`
- **THEN** `scanScenarioTraceability` marks all of them `skipped: true` and lists them in `skippedIds`

### Requirement: Guardrail Blank-Line Boundary, Colon Typo Heading, and Semantic Parenthetical Preservation
`delta-merger.ts` MUST reject colon-suffixed near-miss headings (`## REMOVED Invariants:`) and stop `invariantBlockHasGuardrail` at blank lines so unrelated EOF guardrails never block removing a distinct final prose invariant. `doctor-spec-index.ts` MUST only strip boilerplate/meta parenthetical suffixes (e.g. `（沿用既有活规范）`, `（纯 std）`, `(inherited)`, `(legacy)`) during near-duplicate checks so distinct semantic parentheticals like `(anonymous)` vs `(authenticated)` or `(<= 100ms)` vs `(<= 500ms)` are never falsely warned.

#### Scenario [S5]: Rejects `## REMOVED Invariants:`, allows removing final prose invariant before EOF guardrail, and preserves distinct semantic parentheticals
- **WHEN** a delta uses `## REMOVED Invariants:`, or removes the last plain prose invariant in a spec that has a standalone EOF `<!-- specrule-forbid -->` separated by a blank line, or a living spec has two invariants differing by `(anonymous)` vs `(authenticated)`
- **THEN** `## REMOVED Invariants:` fails closed with error, removing the unrelated final prose invariant succeeds while preserving the EOF guardrail, and `(anonymous)` vs `(authenticated)` stays `status: 'ok'`

### Invariant: 零误伤体验优化绝不降低既有安全围栏（零信任拒止、19 项 Y1 防篡改、仓内任意深度软链拦截与 STRICT 探针硬门保持 100% 生效）

### Invariant: 跨进程文件锁严禁降级为无锁写或覆盖他人活锁；所有词法/守恒加固必须保持既有 8 语言测试与合法局部重构零误杀。

### Invariant: `specializeRustRed` 仅允许仓内非软链成员及非软链 `tests/` 路径；`--no-fail-fast` 永不计作过滤目标且永不在 `--` 后放行；显式 `-p`/`--package` 永不跨包回退。

### Invariant: 负向 HTTP 断言与 1-hop 辅助函数识别必须严格防伪：绝不计入裸 `400`、字面量永真式（`assert_eq!(400, 400)`/`assert_eq!(Err(1), Err(1))`）、弱反向 `!= 200` 或未在同文件函数体内真实断言状态码的空壳 helper。

### Invariant: Gate A 失败短路 Gate B 必须同步清除 `.specrule.yaml` 中既有 `verifiedFingerprint` 并写入 `Spec Validation: FAIL` 证据，绝不可遗留陈旧假绿凭证。

### Invariant: `verifyCargoProbeExecution` 分离流兜底仅允许从严格尾部剥离 `0/0/0` `Doc-tests` 块，严禁过滤中段块或允许 0-test 探针借 doc-test 冒充通过。

### Invariant: `assertProbeCommandNotReusingOrdinaryTestCmd` 必须逐段校验每条普通验证命令子句及其顺序 `cwdState`，严禁借 `ls`/`cd` 回退/空白或包装器命令绕过 `.probes/` 约束。
