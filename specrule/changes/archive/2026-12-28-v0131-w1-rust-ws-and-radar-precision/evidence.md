# Verification Evidence: v0131-w1-rust-ws-and-radar-precision

<!-- Machine-parsed section: keep headings and PASS/FAIL labels in English -->
### Verification Run — 2026-12-28T01:39:30.082Z
- Spec Validation: PASS (0 issue(s))
- Workspace Fingerprint: `67536fc79071e91e`
- **Test** (`npm test`): **PASS** (exit 0, 134014ms)
```text
 [32m✓[39m tests/v090-finish-fingerprint-reuse.test.ts [2m([22m[2m4 tests[22m[2m)[22m[33m 15534[2mms[22m[39m
   [32m✓[39m v0.9.0 safe fresh-verification fingerprint reuse in `specrule finish` [2m(4)[22m
     [33m[2m✓[22m[39m [S1] reuses fresh passing verification in `finish` (1 test run total) while standalone `verify` always re-executes[33m 8721[2mms[22m[39m
     [33m[2m✓[22m[39m [S2] refuses reuse and re-runs tests whenever code, spec artifacts, evidence.md, commands, package.json#scripts, or --test override changes[33m 2755[2mms[22m[39m
     [33m[2m✓[22m[39m [S3] emits delta-only MODIFIED spec template when living spec exists and ADDED when absent (en & zh-CN)[33m 698[2mms[22m[39m
     [33m[2m✓[22m[39m [S4] invalidates reuse & blocks live when living-spec guardrails change, surfaces proactive [Active Guardrails] radar, and emits Rust #[test] probe hint[33m 3358[2mms[22m[39m
 [32m✓[39m tests/verify-and-diff.test.ts [2m([22m[2m6 tests[22m[2m)[22m[33m 20139[2mms[22m[39m
   [32m✓[39m diff preview, content-tree fingerprinting & deterministic verifier [2m(6)[22m
     [33m[2m✓[22m[39m executes verification commands, rejects zero-command runs, and enforces streaming hang detection + CPU liveness + maxTimeoutMs[33m 15551[2mms[22m[39m
     [33m[2m✓[22m[39m content-tree fingerprint survives git add, git commit, and tasks.md checkoff, yet catches Chinese filename, spec, config, and non-Git edits[33m 4272[2mms[22m[39m

[2m Test Files [22m [1m[32m98 passed[39m[22m[90m (98)[39m
[2m      Tests [22m [1m[32m485 passed[39m[22m[2m | [22m[33m5 skipped[39m[90m (490)[39m
[2m   Start at [22m 09:37:11
[2m   Duration [22m 127.88s[2m (tests 98%, import 1%)[22m
```
- **Lint** (`npm run typecheck`): **PASS** (exit 0, 4495ms)
```text
> specrule@0.13.0 typecheck
> tsc --noEmit
```
- **Build** (`npm run build`): **PASS** (exit 0, 5691ms)
```text
> specrule@0.13.0 build
> tsc -p tsconfig.json
```

<!-- SPECRULE:REVIEW:START -->
### Two-Stage Review Record — 2026-12-28T01:39:59.011Z
- Workspace Fingerprint: `67536fc79071e91e`
- Artifacts Fingerprint: `b510c48f7b2d8511`
- Review Tier: `standard` (computed: `standard`, reviewer: `subagent`)
- Stage 1 Spec Compliance: PASS
- Stage 2 Code Quality: PASS
- Notes: Helium 2-round blind audit GO; full test suite + lint:size (max 688L, 0 soft) + lint:cycles (0 cycles) green; Rust workspace glob RED/probe & radar precision verified. | Wave-1 crucible fixes archived: Cargo glob workspace RED/probe, declared crate qualified paths, and living-spec radar precision.
<!-- SPECRULE:REVIEW:END -->
