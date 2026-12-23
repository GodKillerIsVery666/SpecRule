# Verification Evidence: v0110-step-a-adapters

### Adversarial Probe Receipt — 2026-12-23T11:45:53.416Z
- Code Fingerprint: `129a341066c6547d` (unchanged before/after probe)
- Probe Hash: `9713cbd636a727f1` | Cases: 3 | Assertions: 9 | Result: **PASS** (exit 0, 3931ms)
- Files: specrule/changes/v0110-step-a-adapters/.probes/__sr_probe_v0110_step_a_audit.test.ts
```text
[1m[30m[46m RUN [49m[39m[22m [36mv5.1.2 [39m[90mF:/ZcodeProject/SpecRule[39m

 [32m✓[39m specrule/changes/v0110-step-a-adapters/.probes/__sr_probe_v0110_step_a_audit.test.ts [2m([22m[2m3 tests[22m[2m)[22m[33m 2318[2mms[22m[39m
   [32m✓[39m v0.11.0 Step A blind audit probe (Helium edge cases) [2m(3)[22m
     [33m[2m✓[22m[39m [S1][Invariant] falls back past empty tool_name and blocks shell-smuggling through read-only or text_editor tool names[33m 359[2mms[22m[39m
     [33m[2m✓[22m[39m [S4][Invariant] fails closed in sandbox --verify when forbidden workspace hooks dir appears[33m 1955[2mms[22m[39m

[2m Test Files [22m [1m[32m1 passed[39m[22m[90m (1)[39m
[2m      Tests [22m [1m[32m3 passed[39m[22m[90m (3)[39m
[2m   Start at [22m 19:45:50
[2m   Duration [22m 2.63s[2m (tests 95%, transform 2%, import 2%)[22m
```

### Adversarial Probe Receipt — 2026-12-23T11:45:58.569Z
- Code Fingerprint: `2f57e339582b33e0` (unchanged before/after probe)
- Probe Hash: `9713cbd636a727f1` | Cases: 3 | Assertions: 9 | Result: **PASS** (exit 0, 3883ms)
- Files: specrule/changes/v0110-step-a-adapters/.probes/__sr_probe_v0110_step_a_audit.test.ts
```text
[1m[30m[46m RUN [49m[39m[22m [36mv5.1.2 [39m[90mF:/ZcodeProject/SpecRule[39m

 [32m✓[39m specrule/changes/v0110-step-a-adapters/.probes/__sr_probe_v0110_step_a_audit.test.ts [2m([22m[2m3 tests[22m[2m)[22m[33m 2218[2mms[22m[39m
   [32m✓[39m v0.11.0 Step A blind audit probe (Helium edge cases) [2m(3)[22m
     [33m[2m✓[22m[39m [S1][Invariant] falls back past empty tool_name and blocks shell-smuggling through read-only or text_editor tool names[33m 362[2mms[22m[39m
     [33m[2m✓[22m[39m [S4][Invariant] fails closed in sandbox --verify when forbidden workspace hooks dir appears[33m 1851[2mms[22m[39m

[2m Test Files [22m [1m[32m1 passed[39m[22m[90m (1)[39m
[2m      Tests [22m [1m[32m3 passed[39m[22m[90m (3)[39m
[2m   Start at [22m 19:45:55
[2m   Duration [22m 2.48s[2m (tests 98%, import 1%, transform 1%)[22m
```

<!-- Machine-parsed section: keep headings and PASS/FAIL labels in English -->
### Verification Run — 2026-12-23T11:48:35.048Z
- Spec Validation: PASS (0 issue(s))
- Workspace Fingerprint: `2f57e339582b33e0`
- **Test** (`npm test`): **PASS** (exit 0, 147871ms)
```text
     [33m[2m✓[22m[39m [S3] emits delta-only MODIFIED spec template when living spec exists and ADDED when absent (en & zh-CN)[33m 1086[2mms[22m[39m
     [33m[2m✓[22m[39m [S4] invalidates reuse & blocks live when living-spec guardrails change, surfaces proactive [Active Guardrails] radar, and emits Rust #[test] probe hint[33m 4129[2mms[22m[39m
 [32m✓[39m tests/verify-and-diff.test.ts [2m([22m[2m6 tests[22m[2m)[22m[33m 20654[2mms[22m[39m
   [32m✓[39m diff preview, content-tree fingerprinting & deterministic verifier [2m(6)[22m
     [33m[2m✓[22m[39m executes verification commands, rejects zero-command runs, and enforces streaming hang detection + CPU liveness + maxTimeoutMs[33m 16108[2mms[22m[39m
     [33m[2m✓[22m[39m content-tree fingerprint survives git add, git commit, and tasks.md checkoff, yet catches Chinese filename, spec, config, and non-Git edits[33m 4283[2mms[22m[39m
 [32m✓[39m tests/v0105-legacy-syntax-longevity.test.ts [2m([22m[2m4 tests[22m[2m)[22m[33m 80996[2mms[22m[39m
   [32m✓[39m v0.10.5 legacy syntax hardening, Week-3 longevity guards & multi-module manual-cmd advisor [2m(4)[22m
     [33m[2m✓[22m[39m [S3] passes 30-consecutive-archive Week-3 longevity stress test with bounded context injection, deduplicated invariants, preserved contractTests, and read-only doctor bloat warning[33m 78498[2mms[22m[39m
     [33m[2m✓[22m[39m [S4] generates read-only copy-paste multi-module manual-cmd YAML snippets (Maven, Gradle, C#, C++) without touching config.yaml or false-triggering single-module repos[33m 2467[2mms[22m[39m

[2m Test Files [22m [1m[32m76 passed[39m[22m[90m (76)[39m
[2m      Tests [22m [1m[32m375 passed[39m[22m[2m | [22m[33m5 skipped[39m[90m (380)[39m
[2m   Start at [22m 19:46:06
[2m   Duration [22m 140.69s[2m (tests 99%, import 1%)[22m
```
- **Lint** (`npm run typecheck`): **PASS** (exit 0, 3410ms)
```text
> specrule@0.10.7 typecheck
> tsc --noEmit
```
- **Build** (`npm run build`): **PASS** (exit 0, 4384ms)
```text
> specrule@0.10.7 build
> tsc -p tsconfig.json
```

<!-- SPECRULE:REVIEW:START -->
### Two-Stage Review Record — 2026-12-23T11:49:01.432Z
- Workspace Fingerprint: `2f57e339582b33e0`
- Artifacts Fingerprint: `243a988b99d59278`
- Review Tier: `standard` (computed: `standard`, reviewer: `subagent`)
- Stage 1 Spec Compliance: PASS
- Stage 2 Code Quality: PASS
- Notes: Helium blind audit found 0 P0/P1 and 4 P2 polish items (empty tool_name fallback, read-only shell smuggling, falsy 0/false env flags, sandbox forbidden hooks check); all 4 fixed, probe 9713cbd636a727f1 passed 3/3 and promoted; 76/76 suites + lint:size + lint:cycles + doctor green.
<!-- SPECRULE:REVIEW:END -->
