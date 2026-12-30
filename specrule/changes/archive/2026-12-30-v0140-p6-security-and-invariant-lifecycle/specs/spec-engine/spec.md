# Delta Spec: spec-engine

## ADDED Requirements

### Requirement: Fenced-Safe Evidence Parsing and Anti-Breakout Output Fencing
`parseEvidenceStatus` in `src/core/spec-evidence-parser.ts` MUST mask Markdown code blocks via `computeBlockCodeLineMask` before scanning `### Verification Run`, `- Workspace Fingerprint`, `- Spec Validation`, and command PASS/FAIL lines, and MUST reject unanchored Markdown fingerprints (`return 'unverified'`) whenever `options.strictFingerprint === true && options.metaVerifiedFingerprint === null`. `formatEvidenceEntry` in `src/core/verifier.ts` MUST use a backtick fence strictly longer than any backtick run inside `outputTail` so malicious test output cannot break out of the fenced block.

#### Scenario [S1]: Blocks spoofed `### Verification Run` inside fenced test output and rejects null meta fingerprint in strict mode
- **WHEN** a failing `evidence.md` contains a spoofed `### Verification Run` + `PASS` + current fingerprint inside test output (even containing triple backticks), or `metaVerifiedFingerprint` is explicitly `null` under `strictFingerprint: true`
- **THEN** `formatEvidenceEntry` wraps triple-backtick output in a `>=4`-backtick fence and `parseEvidenceStatus` returns `'failed'` (never `'valid'`) and `'unverified'` when `metaVerifiedFingerprint === null`

### Requirement: Multi-Attribute Lookback and Trailing Skip Attribute Detection
`scanScenarioTraceability` in `src/core/traceability/scenario-scan.ts` MUST scan up to 12 contiguous comment/attribute lines backward for non-Python tests AND scan forward across contiguous attribute lines (up to 6 lines before function/brace start) so trailing `#[ignore]`, `@Disabled`, or `[Ignore]` placed after `#[test]` / `@Test` / `[Fact]` marks the scenario as skipped.

#### Scenario [S2]: Detects trailing `#[ignore]` / `@Disabled` / `[Ignore]` and deep multi-attribute `[S1]` tags
- **WHEN** a Rust/Java/C# test places `#[ignore]`/`@Disabled`/`[Ignore]` on the line AFTER `#[test]`/`@Test`/`[Fact]` or stacks 4+ attributes between `// [S1]` and `#[test]`
- **THEN** `scanScenarioTraceability` marks the skipped test as `skipped: true` (failing traceability if no active test maps that scenario) and resolves tags stacked >2 lines above

### Requirement: Audited `## REMOVED Invariants` Lifecycle and REMOVED-Section Integrity
`parseDeltaSpec` MUST NOT collect invariants found inside `## REMOVED Requirements` into `delta.invariants`. `parseDeltaSpec` and `mergeDeltaSpec` MUST accept invariants-only deltas and support explicit `## REMOVED Invariants` (plus Chinese aliases `## 删除的不变量` / `## 移除的不变量`) with strict guardrails: exact NFKC normalized match only; mandatory non-empty reason (`>=8` non-whitespace chars); fail-closed denial (`INVARIANT_GUARDRAIL_REMOVAL_DENIED`) if the target invariant block contains a `specrule-forbid` or `specrule-require` directive; error on missing target unless `idempotent && allowAlreadyRemoved`; error on near-miss unknown invariant-removal H2 headings; removal applied BEFORE appending `delta.invariants`; and automatic escalation to `strict` review tier with explicit `REMOVED INVARIANT` lines in `.review-brief.md`.

#### Scenario [S3]: Prevents REMOVED-section invariant resurrection and enforces fail-closed `## REMOVED Invariants` with STRICT escalation
- **WHEN** a delta embeds `### Invariant:` inside `## REMOVED Requirements`, or declares `## REMOVED Invariants` targeting a prose invariant with valid reason, a missing invariant, an entry missing a reason, or a `specrule-forbid`-bearing invariant
- **THEN** `## REMOVED Requirements` invariants are never appended, valid prose invariant removal succeeds before additions and escalates `computeReviewPlan` to `strict` with brief outline, while missing targets, empty reasons, near-miss headings, and guardrail-bearing targets fail closed with errors

### Requirement: Fail-Closed HEAD Guardrail Baseline and Symlink-Safe Contract Test Reads
`checkForbidGuardrails` MUST NOT silently swallow git read errors when verifying the `HEAD` living-spec guardrail baseline on a Git repository (`HEAD` read failure emits a fail-closed violation). `checkLivingContractIntegrity` and `updateSpecIndex` MUST reject symlinked or out-of-repo `contractTests` paths instead of reading external files to satisfy `CONTRACT_TEST_SHRINK`.

#### Scenario [S4]: Blocks symlinked external contract test bypass and reports HEAD guardrail baseline read errors fail-closed
- **WHEN** a bound contract test path is replaced by a symlink pointing outside the repository, or `HEAD` living-spec guardrail inspection fails in a Git repo
- **THEN** `checkLivingContractIntegrity` reports a `CONTRACT_TEST_SHRINK` violation and `updateSpecIndex` refuses to bind symlinked test targets

## Invariants
- `parseEvidenceStatus` 必须始终先屏蔽围栏代码块再解析验证头与结果，严禁测试输出通过 stdout 伪造 `Verification Run` 或 `PASS`。
- `## REMOVED Invariants` 严禁删除任何包含 `specrule-forbid`/`specrule-require` 机械护栏的不变量块，且必须精确匹配、附带审计理由并强制升级 `strict` 审查。
