# Delta Spec: spec-engine

## ADDED Requirements

### Requirement: Change Baseline Anchor & Committed Diff Governance
`specrule new` MUST record the repository baseline (`baseSha`, `baseTree`, and local Git ref `refs/specrule/anchors/<change-id>`) so commits made during an active change remain fully visible to `specrule-forbid` guardrails, risk tier classification, contract-test integrity, and test suite delta computation, while failing closed (`BASELINE_TAMPERED`) whenever the anchor is tampered with or unreachable.

#### Scenario [S1]: Mid-change commits cannot bypass guardrails or STRICT tier
- **WHEN** a change is created via `specrule new`, production code violating a `specrule-forbid` rule or touching a security path is committed with `git commit` before running `specrule verify`
- **THEN** `verify` and `computeReviewPlan` MUST include the committed `baseSha..HEAD` diff (and `baseTree..HEAD` after `git commit --amend`), blocking with `GUARDRAIL_VIOLATION` and escalating to `STRICT` instead of reporting 0 changed files.

#### Scenario [S2]: Tampered or broken baseline anchor fails closed
- **WHEN** `baseSha` in `.specrule.yaml` is manually altered away from `refs/specrule/anchors/<id>` (or deleted while the ref exists, or replaced with an unreachable Git object, or drifts from `.red-receipt.json` `baseShaAtRed`)
- **THEN** `verify` / `finish` / `computeReviewPlan` MUST fail closed with `BASELINE_TAMPERED` rather than downgrading review tier or exiting 0; archiving/abandoning the change cleans up `refs/specrule/anchors/<id>` via CAS `update-ref -d`.

### Requirement: Multi-Language Assertion Counting, Pure-Java Probe Detection & Safe Java main() Extension
Assertion counting and test conservation MUST strip comments and string literals (including Rust raw strings and Java text blocks), never count `.expect(...)` method calls as assertions, recognize standard static-imported Java/JUnit assertions, allow strictly trailing calls to newly added safe `test_*` methods in Java `main()`, and detect pure-Java repos without Maven/Gradle manifests.

#### Scenario [S3]: Rust .expect() not overcounted, string-literal fake assertions ignored, and Java static assertions & pure-Java probe detection work
- **WHEN** counting assertions in Rust tests with `.expect(...)`, fake assertions inside string literals (`"assertEquals(1,1)"` / `r#"assert_eq!(1,1)"#` / `"""assertTrue(true)"""`), or Java tests calling `assertEquals(...)` / `assertThrowsIllegalArg(...)`, and probing a pure `javac` repo without `pom.xml`/`build.gradle`
- **THEN** `.expect(...)` and string-literal fakes MUST contribute 0 assertions, Java static assertions MUST be counted accurately, `detectProjectProbeLang` MUST return `'java'`, and `probeFileHint('java')` MUST return `.probes/SrProbeAdversarialTest.java`.

#### Scenario [S4]: Java main() allows only safe trailing calls to new test_* methods while rejecting tampering
- **WHEN** a pure Java test file appends a new `static void test_extra()` method and a single trailing `test_extra();` call at the end of `main(String[] args)`
- **THEN** RED→GREEN conservation MUST pass; however deleting/reordering existing `main()` calls, inserting `if (false)`/`return`/`System.exit` in `main()` or in the new test method MUST fail with `RED_RECEIPT_INVALID`.

### Requirement: Worktree Lifecycle Polish, Probe Tag Deduplication & Store Sync Alias
Worktree CLI MUST accumulate repeated `--touch` flags, support post-archive `worktree remove` cleanup, summarize all active slices in `worktree status <id>`, deduplicate `PROBE_TAG_UNSPECIFIED` entries, and expose `specrule sync --stores`.

#### Scenario [S5]: Worktree repeatable --touch, aggregated slice status, and post-archive remove
- **WHEN** creating a worktree with repeated `--touch f1 --touch f2`, querying `worktree status <id>` without `--slice`, or running `worktree remove <id> --slice a` after the change has been archived
- **THEN** both globs MUST be retained, status MUST summarize all slices (`slices` array in JSON), and post-archive `remove` MUST safely clean up clean merged worktrees/branches (still refusing dirty worktrees without `--force`).

#### Scenario [S6]: PROBE_TAG_UNSPECIFIED single-report deduplication and specrule sync --stores
- **WHEN** a probe references an undeclared tag like `[P1]` or a user runs `specrule sync --stores`
- **THEN** `[P1]` MUST be reported only once per test case in `PROBE_TAG_UNSPECIFIED`, and `specrule sync --stores` MUST sync configured read-only stores identically to `specrule update` (failing cleanly on invalid/missing stores without fallback).

### Invariant: 变更基线锚点篡改（`BASELINE_TAMPERED`）、注释/字符串伪造断言、Rust `.expect()` 误计以及 Java `main()` 跳过/删除调用绝不得静默绕过确定性门禁，且归档后 `worktree remove` 不得删除脏工作树或未合并分支（无 `--force`）。
