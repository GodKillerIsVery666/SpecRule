# Delta Spec: spec-governance

## REMOVED Requirements

### Requirement: Release 流水线 macOS 队列饿死与真实失败权威 fail-closed 分离
Superseded by `Fail-Closed macOS Runner-Acquisition Failure Routing in Release Publish Gate` (which decoupled `publish.needs` from `verify-macos` skip cascades and added polling `macos_gate`).

### Requirement: publish 条件采用 always() 配合最小排队时长防人工短时取消绕过
Superseded by `Fail-Closed macOS Runner-Acquisition Failure Routing in Release Publish Gate` (which removed `publish.if: always()` in favor of `needs: [verify]` + fail-closed Attempt Jobs API polling).

## ADDED Requirements

### Requirement: Bounded Non-Busy Stdin Backoff for Split Plan
`readStdinBounded` in `src/core/spec-split/validator.ts` MUST NOT busy-spin on non-blocking `EAGAIN`/`EINTR` reads; it MUST apply bounded exponential backoff sleep and enforce a deterministic total deadline (`INVALID_SPLIT_PLAN` on timeout) while keeping strict size, fatal UTF-8, and BOM stripping guarantees.

#### Scenario [S1]: Non-blocking EAGAIN retries with backoff and fails closed on deadline
- **WHEN** stdin read repeatedly yields `EAGAIN` before succeeding or exceeds the configured timeout budget
- **THEN** `readStdinBounded` backs off cleanly instead of busy-spinning, succeeds if data arrives within budget, and throws `INVALID_SPLIT_PLAN` on timeout.

### Requirement: Default-English Thinking Protocol and Explicit Design Boundaries
`renderLanguageProtocol` in `src/core/protocol.ts` MUST keep internal thinking/reasoning summaries in English by default unless explicitly requested otherwise by the user, while keeping all user-facing outputs aligned with the configured user language; `README.md`, `README_en.md`, and `SECURITY.md` MUST transparently document SpecRule's 4 engineering boundaries (lexical/regex guardrails vs AST audit, multi-module `manual-cmd`, fail-closed `CONTRACT_TEST_SHRINK`, and L0/L1/L2 enforcement tiers).

#### Scenario [S2]: Thinking stays English by default while user-facing outputs stay localized
- **WHEN** `renderLanguageProtocol('zh-CN')` or `renderLanguageProtocol('auto')` is rendered
- **THEN** it specifies English by default for internal thinking/reasoning unless the user explicitly requests switching, while requiring Simplified Chinese / user language consistency across all user-facing outputs.

#### Scenario [S3]: Bilingual READMEs and SECURITY.md publish transparent engineering boundaries
- **WHEN** `README.md`, `README_en.md`, and `SECURITY.md` are inspected
- **THEN** all three clearly state that zero-dependency lexers are deterministic drift guards rather than AST/control-flow security auditors, multi-module compiled projects use `manual-cmd`, non-parameterized contract test reductions require explicit migration directives, and L0/L1/L2 tiers (including Husky manual hook snippet) are explicitly distinguished.

### Requirement: Sub-Minute Default Test Loop, Decoupled Registry Tests, Node 24 CI Actions & Residual Micro-Hardening
`package.json` MUST expose `test:heavy` and `test:all` so default `npm test` excludes the two multi-minute soak suites while CI/Release still run both `npm test` and `npm run test:heavy` on Node 24-native `actions/*@v5`; historical adapter-promotion tests MUST assert capability invariants dynamically instead of hardcoding mutable global verified counts; and `output-classifier.ts`, `spec-guardrails.ts` summaries, and `update.ts` text output MUST close the 3 v96 non-blocking hardening notes.

#### Scenario [S4]: Fast default test scripts, full CI/Release coverage on Actions v5, and decoupled adapter assertions
- **WHEN** `package.json`, `.github/workflows/ci.yml`, `.github/workflows/release.yml`, and historical adapter tests are audited
- **THEN** `package.json` defines `test:heavy` and `test:all`, CI/Release run `npm test` + `npm run test:heavy` with `actions/checkout@v5`, `actions/setup-node@v5`, and `actions/cache@v5`, and historical promotion tests derive counts dynamically from `TOOL_ADAPTERS`.

#### Scenario [S5]: Residual v96 micro-hardening (dotted inline SyntaxError, safe guardrail summaries, and non-dry-run configWarnings)
- **WHEN** `classifyRedOutput` sees an inline `AssertionError: builtins.SyntaxError: bad`, `collectActiveGuardrailSummaries` scans a repo with `.hidden` or symlinked specs, or `runUpdateCommand` runs non-dry-run with deprecated `riskGlobs: { strict: [...] }`
- **THEN** `classifyRedOutput` returns `invalid`, `collectActiveGuardrailSummaries` skips `.hidden`/symlinked specs via `readSafeLivingSpecMarkdown`, and `runUpdateCommand` surfaces the deprecation warning in text output too.

### Invariant: Splitting slow soak tests into `test:heavy` MUST NEVER drop any test file from CI/Release execution or shrink any bound `contractTests` baseline, and `readStdinBounded` MUST NEVER busy-spin indefinitely on `EAGAIN`.
