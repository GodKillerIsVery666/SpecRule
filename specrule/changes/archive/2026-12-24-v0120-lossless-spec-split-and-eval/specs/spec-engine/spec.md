# Delta Specification: spec-engine

## ADDED Requirements

### Requirement: Lossless Living-Spec Split Planning and Mechanically Verified Splitting under `specrule sync`
`specrule sync` MUST support read-only `--split-plan <cap> [--max-lines <n>] [--json]` and atomic lossless `--split <cap> --plan <file> [--dry-run] [--allow-oversize] [--json]` without adding any new top-level CLI subcommand (`<= 25`), enforcing 100% conservation of Requirements, Scenarios, full multi-line Invariant blocks, `specrule-forbid`/`specrule-require` guardrails, and bound `contractTests` baselines.

#### Scenario [S1]: Deterministic split planning, lossless split execution, dry-run purity, and 25-command cap
- **WHEN** `specrule sync --split-plan <cap> --json` and `specrule sync --split <cap> --plan <file>` are executed on a bloated living spec
- **THEN** `--split-plan` writes zero files and outputs a deterministic `planVersion: 1` plan with `sourceDigest`
- **AND** `--dry-run` validates all conservation rules with zero disk writes, while real `--split` atomically updates `specrule/specs/*/spec.md` and `specrule/spec-index.json`, conserving 100% of requirements, scenarios, multi-line invariants, guardrails, and `contractTests` baselines (`Math.max(old, cur)`, `counterVersion: 2`) so `specrule doctor` reports zero `SPEC_BLOAT` advisories.

#### Scenario [S2]: Fail-closed conservation, drift, active-change, symlink, mode-conflict, and bloat guards
- **WHEN** `specrule sync` receives conflicting mode flags (`SYNC_MODE_CONFLICT`), a drifted `sourceDigest` (`SPLIT_SOURCE_DRIFT`), an active unarchived change targeting `<cap>` (`SPLIT_ACTIVE_CHANGE_CONFLICT`), an empty remaining source (`SPLIT_EMPTY_SOURCE`), an undeclared existing target (`TARGET_ALREADY_EXISTS`), any dropped/duplicated requirement, dropped multi-line bare invariant, dropped guardrail, dropped contract test, oversized post-split target (`POST_SPLIT_BLOAT` without `--allow-oversize`), or symlink/out-of-repo `--plan` or target paths
- **THEN** the command aborts with a non-zero exit code and deterministic machine error code while leaving `specrule/specs/` and `specrule/spec-index.json` byte-for-byte untouched.

#### Scenario [S5]: Explicit `append: true` target merge conservation and atomic rollback on write fault
- **WHEN** a split plan targets an existing capability with `append: true`
- **THEN** pre-existing target requirements, invariants, guardrails, and `contractTests` are conserved alongside migrated entries (rejecting duplicate requirement collisions), and any injected write failure restores every pre-existing spec and `spec-index.json` without leaving orphan directories.

### Requirement: Dirty-Path Context-Aware Session Handoff and Black-Box Post-Compaction Behavioral Evaluation
`specrule handoff` MUST query living-spec context using dirty working-tree paths and active-change targets (surfacing `activeGuardrails` and `contextHint`), and the repository MUST ship a zero-network black-box CLI post-compaction behavioral evaluation (`scripts/eval-post-compaction.mjs`) verifying survival across 5 adversarial post-compaction traps with zero false positives.

#### Scenario [S3]: Post-split context-aware handoff recall of dirty-file invariants and guardrails
- **WHEN** a bloated living spec has been split into domain capabilities and a workspace has dirty files belonging to a newly split target capability
- **THEN** `specrule handoff --json` passes those dirty paths into `querySpecContext`, surfacing the newly split capability's invariants, active `specrule-forbid`/`specrule-require` guardrails, and a concrete `contextHint` command without modifying workspace files.

#### Scenario [S4]: Black-box CLI post-compaction evaluation across 5 adversarial scenarios with zero false positives
- **WHEN** `node scripts/eval-post-compaction.mjs --json` executes real `specrule` CLI subprocesses across isolated Git repos simulating post-`/compact` resumption
- **THEN** all 5 scenarios (RED assertion weakening/skip block, dual-change `specHash` isolation, post-split `handoff`+`context`+`specrule-forbid` recall, post-split `CONTRACT_TEST_SHRINK` survival, and unverified direct `finish` block) pass both negative block checks and positive clean-implementation controls with `falsePositives === 0`.

### Invariant: Lossless Living-Spec Split Conservation and Zero-Regression Post-Compaction Enforcement
Splitting a living spec via `specrule sync --split` MUST NEVER drop or weaken any Requirement, Scenario, multi-line Invariant block, `specrule-forbid`/`specrule-require` guardrail, or `contractTests` baseline, MUST refuse active-change conflicts, source drift, and symlink escapes fail-closed, and MUST preserve 100% post-compaction CLI enforcement across newly split capabilities.

## MODIFIED Requirements

### Requirement: Fail-Closed macOS Runner-Acquisition Failure Routing in Release Publish Gate
The release workflow's `publish` job MUST depend solely on `verify` (`needs: [verify]`) so GitHub Actions's infrastructure runner-acquisition cancellation of `verify-macos` cannot silently skip `publish`, and MUST execute a fail-closed polling `macos_gate` first step that polls the GitHub Attempt Jobs API until `verify-macos` completes — proceeding ONLY on `MACOS_PASSED` (`conclusion === "success"`) or `STARVED_CONFIRMED` (`conclusion === "cancelled"`, empty `runner_name`, `0` steps, `queuedMs >= 600000`, complete pagination) and aborting fail-closed on any real macOS failure, mid-run cancel, short cancel, or timeout.

#### Scenario [S6]: Polling macos_gate passes on real macOS success or confirmed starvation and fails closed on every real failure
- **WHEN** `release.yml`'s `publish` job runs after `verify` succeeds
- **THEN** `publish.needs` equals `['verify']` (without `!cancelled()` or `verify-macos` skip cascade), and `macos_gate` polls `/attempts/${GITHUB_RUN_ATTEMPT}/jobs?per_page=100` returning `MACOS_PASSED` on `conclusion === "success"`, `STARVED_CONFIRMED` on confirmed 10m+ unbooted runnerless cancellation, and `FAIL_CLOSED` on every failure, mid-run cancel, short cancel, or timeout.

