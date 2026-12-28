# Verification Evidence: v0131-p2-symlink-and-scrub-fixes

<!-- Machine-parsed section: keep headings and PASS/FAIL labels in English -->
### Verification Run — 2026-12-28T01:22:08.391Z
- Spec Validation: PASS (0 issue(s))
- Workspace Fingerprint: `cce2416f2126d21c`
- **Test** (`npm test`): **PASS** (exit 0, 119930ms)
```text
 [32m✓[39m tests/v090-finish-fingerprint-reuse.test.ts [2m([22m[2m4 tests[22m[2m)[22m[33m 14298[2mms[22m[39m
   [32m✓[39m v0.9.0 safe fresh-verification fingerprint reuse in `specrule finish` [2m(4)[22m
     [33m[2m✓[22m[39m [S1] reuses fresh passing verification in `finish` (1 test run total) while standalone `verify` always re-executes[33m 8184[2mms[22m[39m
     [33m[2m✓[22m[39m [S2] refuses reuse and re-runs tests whenever code, spec artifacts, evidence.md, commands, package.json#scripts, or --test override changes[33m 2672[2mms[22m[39m
     [33m[2m✓[22m[39m [S3] emits delta-only MODIFIED spec template when living spec exists and ADDED when absent (en & zh-CN)[33m 729[2mms[22m[39m
     [33m[2m✓[22m[39m [S4] invalidates reuse & blocks live when living-spec guardrails change, surfaces proactive [Active Guardrails] radar, and emits Rust #[test] probe hint[33m 2709[2mms[22m[39m
 [32m✓[39m tests/verify-and-diff.test.ts [2m([22m[2m6 tests[22m[2m)[22m[33m 18943[2mms[22m[39m
   [32m✓[39m diff preview, content-tree fingerprinting & deterministic verifier [2m(6)[22m
     [33m[2m✓[22m[39m executes verification commands, rejects zero-command runs, and enforces streaming hang detection + CPU liveness + maxTimeoutMs[33m 15163[2mms[22m[39m
     [33m[2m✓[22m[39m content-tree fingerprint survives git add, git commit, and tasks.md checkoff, yet catches Chinese filename, spec, config, and non-Git edits[33m 3488[2mms[22m[39m

[2m Test Files [22m [1m[32m97 passed[39m[22m[90m (97)[39m
[2m      Tests [22m [1m[32m481 passed[39m[22m[2m | [22m[33m5 skipped[39m[90m (486)[39m
[2m   Start at [22m 09:20:06
[2m   Duration [22m 114.05s[2m (tests 98%, import 1%)[22m
```
- **Lint** (`npm run typecheck`): **PASS** (exit 0, 3416ms)
```text
> specrule@0.13.0 typecheck
> tsc --noEmit
```
- **Build** (`npm run build`): **PASS** (exit 0, 4466ms)
```text
> specrule@0.13.0 build
> tsc -p tsconfig.json
```

### Adversarial Probe Receipt — 2026-12-28T01:24:35.705Z
- Code Fingerprint: `cce2416f2126d21c` (unchanged before/after probe)
- Probe Hash: `98c4763c0820c86a` | Cases: 4 | Assertions: 11 | Result: **PASS** (exit 0, 5602ms)
- Files: specrule/changes/v0131-p2-symlink-and-scrub-fixes/.probes/__sr_probe_adversarial.test.ts
```text
[1m[30m[46m RUN [49m[39m[22m [36mv5.1.2 [39m[90mF:/ZcodeProject/SpecRule[39m

 [32m✓[39m specrule/changes/v0131-p2-symlink-and-scrub-fixes/.probes/__sr_probe_adversarial.test.ts [2m([22m[2m4 tests[22m[2m)[22m[32m 64[2mms[22m[39m

[2m Test Files [22m [1m[32m1 passed[39m[22m[90m (1)[39m
[2m      Tests [22m [1m[32m4 passed[39m[22m[90m (4)[39m
[2m   Start at [22m 09:24:33
[2m   Duration [22m 1.59s[2m (import 59%, transform 36%, tests 5%)[22m
```

<!-- SPECRULE:REVIEW:START -->
### Two-Stage Review Record — 2026-12-28T01:25:25.336Z
- Workspace Fingerprint: `cce2416f2126d21c`
- Artifacts Fingerprint: `33085a94833ce70f`
- Review Tier: `strict` (computed: `strict`, reviewer: `subagent`)
- Stage 1 Spec Compliance: PASS
- Stage 2 Code Quality: PASS
- Notes: Helium 2-round audit GO + independent blind probe PASS (4 cases, 11 assertions, exit 0); full suite + lint:size (0 soft) + lint:cycles (0 cycles) green. | P2 hardening closed: buildEffectiveEntries symlink/junction/key eviction + Bearer Base64 padding redaction & failedCmd.label scrubbing.
<!-- SPECRULE:REVIEW:END -->
