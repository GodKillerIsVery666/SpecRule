# Delta Spec: tdd-verification

## ADDED Requirements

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

## Invariants
- `verifyCargoProbeExecution` 分离流兜底仅允许从严格尾部剥离 `0/0/0` `Doc-tests` 块，严禁过滤中段块或允许 0-test 探针借 doc-test 冒充通过。
- `assertProbeCommandNotReusingOrdinaryTestCmd` 必须逐段校验每条普通验证命令子句及其顺序 `cwdState`，严禁借 `ls`/`cd` 回退/空白或包装器命令绕过 `.probes/` 约束。
