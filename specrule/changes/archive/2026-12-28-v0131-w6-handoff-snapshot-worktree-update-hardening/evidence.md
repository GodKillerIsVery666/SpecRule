# Verification Evidence: v0131-w6-handoff-snapshot-worktree-update-hardening

<!-- Machine-parsed section: keep headings and PASS/FAIL labels in English -->
### Verification Run — 2026-12-28T08:24:02.383Z
- Spec Validation: PASS (0 issue(s))
- Workspace Fingerprint: `5e0cc2e534331138`
- **Test** (`npm test`): **PASS** (exit 0, 161859ms)
```text
 [32m✓[39m tests/v090-finish-fingerprint-reuse.test.ts [2m([22m[2m4 tests[22m[2m)[22m[33m 16054[2mms[22m[39m
   [32m✓[39m v0.9.0 safe fresh-verification fingerprint reuse in `specrule finish` [2m(4)[22m
     [33m[2m✓[22m[39m [S1] reuses fresh passing verification in `finish` (1 test run total) while standalone `verify` always re-executes[33m 9098[2mms[22m[39m
     [33m[2m✓[22m[39m [S2] refuses reuse and re-runs tests whenever code, spec artifacts, evidence.md, commands, package.json#scripts, or --test override changes[33m 2889[2mms[22m[39m
     [33m[2m✓[22m[39m [S3] emits delta-only MODIFIED spec template when living spec exists and ADDED when absent (en & zh-CN)[33m 752[2mms[22m[39m
     [33m[2m✓[22m[39m [S4] invalidates reuse & blocks live when living-spec guardrails change, surfaces proactive [Active Guardrails] radar, and emits Rust #[test] probe hint[33m 3312[2mms[22m[39m
 [32m✓[39m tests/verify-and-diff.test.ts [2m([22m[2m6 tests[22m[2m)[22m[33m 20116[2mms[22m[39m
   [32m✓[39m diff preview, content-tree fingerprinting & deterministic verifier [2m(6)[22m
     [33m[2m✓[22m[39m executes verification commands, rejects zero-command runs, and enforces streaming hang detection + CPU liveness + maxTimeoutMs[33m 15621[2mms[22m[39m
     [33m[2m✓[22m[39m content-tree fingerprint survives git add, git commit, and tasks.md checkoff, yet catches Chinese filename, spec, config, and non-Git edits[33m 4175[2mms[22m[39m

[2m Test Files [22m [1m[32m104 passed[39m[22m[90m (104)[39m
[2m      Tests [22m [1m[32m527 passed[39m[22m[2m | [22m[33m5 skipped[39m[90m (532)[39m
[2m   Start at [22m 16:21:12
[2m   Duration [22m 156.99s[2m (tests 98%, import 1%)[22m
```
- **Lint** (`npm run typecheck`): **PASS** (exit 0, 5597ms)
```text
> specrule@0.13.0 typecheck
> tsc --noEmit
```
- **Build** (`npm run build`): **PASS** (exit 0, 6874ms)
```text
> specrule@0.13.0 build
> tsc -p tsconfig.json
```

### Adversarial Probe Receipt — 2026-12-28T08:26:10.775Z
- Code Fingerprint: `5e0cc2e534331138` (unchanged before/after probe)
- Probe Hash: `a3fd270efe19c5b0` | Cases: 4 | Assertions: 5 | Result: **PASS** (exit 0, 9209ms)
- Files: specrule/changes/v0131-w6-handoff-snapshot-worktree-update-hardening/.probes/__sr_probe_adversarial.test.ts
```text
[1m[30m[46m RUN [49m[39m[22m [36mv5.1.2 [39m[90mF:/ZcodeProject/SpecRule[39m

 [32m✓[39m specrule/changes/v0131-w6-handoff-snapshot-worktree-update-hardening/.probes/__sr_probe_adversarial.test.ts [2m([22m[2m4 tests[22m[2m)[22m[33m 4492[2mms[22m[39m
   [32m✓[39m v0131-w6 adversarial blind probe [2m(4)[22m
     [33m[2m✓[22m[39m [S1] handoff strips OSC ANSI and backtick filenames and blocks protected/junction --out[33m 1056[2mms[22m[39m
     [33m[2m✓[22m[39m [S3] refreshReview denies multiline SQL injection near execSync and junctioned specrule/[33m 1168[2mms[22m[39m
     [33m[2m✓[22m[39m [S4][S5][S6] worktree branch guard, fenced evidence isolation, and reanchor junction/receipt reset[33m 2052[2mms[22m[39m

[2m Test Files [22m [1m[32m1 passed[39m[22m[90m (1)[39m
[2m      Tests [22m [1m[32m4 passed[39m[22m[90m (4)[39m
[2m   Start at [22m 16:26:02
[2m   Duration [22m 7.69s[2m (tests 60%, import 24%, transform 16%)[22m
```

<!-- SPECRULE:REVIEW:START -->
### Two-Stage Review Record — 2026-12-28T08:26:51.853Z
- Workspace Fingerprint: `5e0cc2e534331138`
- Artifacts Fingerprint: `61b3677687634f70`
- Review Tier: `strict` (computed: `strict`, reviewer: `subagent`)
- Stage 1 Spec Compliance: PASS
- Stage 2 Code Quality: PASS
- Notes: Wave 6 hardening verified by Helium R1+R2 GO and STRICT blind probe PASS
<!-- SPECRULE:REVIEW:END -->
