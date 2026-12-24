# Delta Specification: spec-engine

## ADDED Requirements

### Requirement: Fail-Closed macOS Runner-Acquisition Failure Routing in Release Publish Gate
The release workflow's `publish` job MUST route both `needs.verify-macos.result == 'cancelled'` and `needs.verify-macos.result == 'failure'` into `macos_gate` when `needs.verify.result == 'success'`, so unbooted GitHub runner-acquisition timeouts (where `needs.*.result` evaluates to `'failure'` while the Jobs API reports `conclusion: "cancelled"`, `runner_name: ""`, `steps: []`, and `queuedMs >= 600000`) are verified authoritatively rather than skipped before inspection, while every real macOS build/test failure remains strictly fail-closed.

#### Scenario [S1]: publish.if and macos_gate route verify-macos failure to API gate and sync 0.11.5 manifests
- **WHEN** `.github/workflows/release.yml` and version manifests are inspected for `v0.11.5`
- **THEN** `publish.if` uses `always()` with `needs.verify.result == 'success'` and allows `'success'`, `'cancelled'`, or `'failure'` for `needs.verify-macos.result`
- **AND** `macos_gate` accepts `MACOS_RESULT` in `{"cancelled", "failure"}` before invoking the GitHub Jobs API check (rejecting any other non-success state such as `skipped`), while all plugin/package manifests match `0.11.5`.

#### Scenario [S2]: macos_gate confirms Release #56 runner-acquisition signature and fails closed on real macOS failures
- **WHEN** `macos_gate` classifies GitHub Jobs API payloads for `MACOS_RESULT=failure` or `MACOS_RESULT=cancelled`
- **THEN** a unique completed job with `conclusion === "cancelled"`, empty `runner_name`, `0` steps, and `queuedMs >= 600000` produces `STARVED_CONFIRMED`
- **AND** any real test failure (`conclusion === "failure"`), allocated runner (`runner_name !== ""`), executed step (`steps.length > 0`), short wait (`queuedMs < 600000`), or truncated pagination produces `FAIL_CLOSED`.

### Invariant: No Real macOS Test Failure May Ever Bypass Publish Gate
Routing `needs.verify-macos.result == 'failure'` into `publish` MUST NEVER weaken `macos_gate`: any `verify-macos` job whose GitHub Jobs API record shows `conclusion !== "cancelled"`, a non-empty `runner_name`, `steps.length > 0`, `queuedMs < 600000`, or pagination/match anomalies MUST fail closed (`exit 1`) before `npm pack` or `npm publish` runs.
