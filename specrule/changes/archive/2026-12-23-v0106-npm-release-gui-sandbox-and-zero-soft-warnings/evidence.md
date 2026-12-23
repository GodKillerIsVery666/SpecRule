# Verification Evidence: v0106-npm-release-gui-sandbox-and-zero-soft-warnings

### Adversarial Probe Receipt — 2026-12-23T10:07:32.004Z
- Code Fingerprint: `6a54e7098cda09ea` (unchanged before/after probe)
- Probe Hash: `620dc6368b49682a` | Cases: 4 | Assertions: 12 | Result: **FAIL** (exit 1, 4625ms)
- Files: specrule/changes/v0106-npm-release-gui-sandbox-and-zero-soft-warnings/.probes/__sr_probe_v0106_blind_audit.test.ts
```text
[36m [2m❯[22m specrule/changes/v0106-npm-release-gui-sandbox-and-zero-soft-warnings/.probes/__sr_probe_v0106_blind_audit.test.ts:[2m28:20[22m[39m
    [90m 26|[39m     [35mconst[39m relYml [33m=[39m fs[33m.[39m[34mreadFileSync[39m(releaseYmlPath[33m,[39m [32m'utf8'[39m)[33m;[39m
    [90m 27|[39m
    [90m 28|[39m     [34mexpect[39m(relYml)[33m.[39m[34mtoMatch[39m([36m/grep -Fxq/[39m)[33m;[39m
    [90m   |[39m                    [31m^[39m
    [90m 29|[39m     expect(relYml).toMatch(/\^package\/\(tests\|specrule\|\\\.git\|src…
    [90m 30|[39m     [34mexpect[39m(relYml)[33m.[39m[34mtoContain[39m([32m'E404'[39m)[33m;[39m

[31m[2m⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯[2/2]⎯[22m[39m


[2m Test Files [22m [1m[31m1 failed[39m[22m[90m (1)[39m
[2m      Tests [22m [1m[31m2 failed[39m[22m[2m | [22m[1m[32m2 passed[39m[22m[90m (4)[39m
[2m   Start at [22m 18:07:28
[2m   Duration [22m 2.92s[2m (tests 90%, import 5%, transform 5%)[22m
```

### Adversarial Probe Receipt — 2026-12-23T10:08:09.133Z
- Code Fingerprint: `19ba4967c53f43f5` (unchanged before/after probe)
- Probe Hash: `620dc6368b49682a` | Cases: 4 | Assertions: 12 | Result: **PASS** (exit 0, 4652ms)
- Files: specrule/changes/v0106-npm-release-gui-sandbox-and-zero-soft-warnings/.probes/__sr_probe_v0106_blind_audit.test.ts
```text
[1m[30m[46m RUN [49m[39m[22m [36mv5.1.2 [39m[90mF:/ZcodeProject/SpecRule[39m

 [32m✓[39m specrule/changes/v0106-npm-release-gui-sandbox-and-zero-soft-warnings/.probes/__sr_probe_v0106_blind_audit.test.ts [2m([22m[2m4 tests[22m[2m)[22m[33m 2526[2mms[22m[39m
   [32m✓[39m v0.10.6 blind adversarial audit [2m(4)[22m
     [33m[2m✓[22m[39m [S2] prepare-ide-level2-sandbox.mjs must fail closed when a copilot managed file is tampered after prepare[33m 2511[2mms[22m[39m

[2m Test Files [22m [1m[32m1 passed[39m[22m[90m (1)[39m
[2m      Tests [22m [1m[32m4 passed[39m[22m[90m (4)[39m
[2m   Start at [22m 18:08:05
[2m   Duration [22m 2.88s[2m (tests 97%, import 1%, transform 1%)[22m
```

<!-- Machine-parsed section: keep headings and PASS/FAIL labels in English -->
### Verification Run — 2026-12-23T10:11:07.972Z
- Spec Validation: PASS (0 issue(s))
- Workspace Fingerprint: `488c2142b4e68786`
- **Test** (`npm test`): **PASS** (exit 0, 157635ms)
```text
     [33m[2m✓[22m[39m [S3] emits delta-only MODIFIED spec template when living spec exists and ADDED when absent (en & zh-CN)[33m 793[2mms[22m[39m
     [33m[2m✓[22m[39m [S4] invalidates reuse & blocks live when living-spec guardrails change, surfaces proactive [Active Guardrails] radar, and emits Rust #[test] probe hint[33m 3755[2mms[22m[39m
 [32m✓[39m tests/verify-and-diff.test.ts [2m([22m[2m6 tests[22m[2m)[22m[33m 20813[2mms[22m[39m
   [32m✓[39m diff preview, content-tree fingerprinting & deterministic verifier [2m(6)[22m
     [33m[2m✓[22m[39m executes verification commands, rejects zero-command runs, and enforces streaming hang detection + CPU liveness + maxTimeoutMs[33m 16567[2mms[22m[39m
     [33m[2m✓[22m[39m content-tree fingerprint survives git add, git commit, and tasks.md checkoff, yet catches Chinese filename, spec, config, and non-Git edits[33m 3981[2mms[22m[39m
 [32m✓[39m tests/v0105-legacy-syntax-longevity.test.ts [2m([22m[2m4 tests[22m[2m)[22m[33m 87509[2mms[22m[39m
   [32m✓[39m v0.10.5 legacy syntax hardening, Week-3 longevity guards & multi-module manual-cmd advisor [2m(4)[22m
     [33m[2m✓[22m[39m [S3] passes 30-consecutive-archive Week-3 longevity stress test with bounded context injection, deduplicated invariants, preserved contractTests, and read-only doctor bloat warning[33m 85073[2mms[22m[39m
     [33m[2m✓[22m[39m [S4] generates read-only copy-paste multi-module manual-cmd YAML snippets (Maven, Gradle, C#, C++) without touching config.yaml or false-triggering single-module repos[33m 2385[2mms[22m[39m

[2m Test Files [22m [1m[32m72 passed[39m[22m[90m (72)[39m
[2m      Tests [22m [1m[32m353 passed[39m[22m[2m | [22m[33m5 skipped[39m[90m (358)[39m
[2m   Start at [22m 18:08:30
[2m   Duration [22m 149.97s[2m (tests 99%, import 1%)[22m
```
- **Lint** (`npm run typecheck`): **PASS** (exit 0, 3180ms)
```text
> specrule@0.10.6 typecheck
> tsc --noEmit
```
- **Build** (`npm run build`): **PASS** (exit 0, 4129ms)
```text
> specrule@0.10.6 build
> tsc -p tsconfig.json
```

### Adversarial Probe Receipt — 2026-12-23T10:11:14.033Z
- Code Fingerprint: `488c2142b4e68786` (unchanged before/after probe)
- Probe Hash: `620dc6368b49682a` | Cases: 4 | Assertions: 12 | Result: **PASS** (exit 0, 3104ms)
- Files: specrule/changes/v0106-npm-release-gui-sandbox-and-zero-soft-warnings/.probes/__sr_probe_v0106_blind_audit.test.ts
```text
[1m[30m[46m RUN [49m[39m[22m [36mv5.1.2 [39m[90mF:/ZcodeProject/SpecRule[39m

 [32m✓[39m specrule/changes/v0106-npm-release-gui-sandbox-and-zero-soft-warnings/.probes/__sr_probe_v0106_blind_audit.test.ts [2m([22m[2m4 tests[22m[2m)[22m[33m 1783[2mms[22m[39m
   [32m✓[39m v0.10.6 blind adversarial audit [2m(4)[22m
     [33m[2m✓[22m[39m [S2] prepare-ide-level2-sandbox.mjs must fail closed when a copilot managed file is tampered after prepare[33m 1778[2mms[22m[39m

[2m Test Files [22m [1m[32m1 passed[39m[22m[90m (1)[39m
[2m      Tests [22m [1m[32m4 passed[39m[22m[90m (4)[39m
[2m   Start at [22m 18:11:11
[2m   Duration [22m 1.98s[2m (tests 98%, import 1%, transform 1%)[22m
```

<!-- SPECRULE:REVIEW:START -->
### Two-Stage Review Record — 2026-12-23T10:12:16.361Z
- Workspace Fingerprint: `488c2142b4e68786`
- Artifacts Fingerprint: `eb2ac2ab6b98ba7d`
- Review Tier: `standard` (computed: `standard`, reviewer: `host`)
- Stage 1 Spec Compliance: PASS
- Stage 2 Code Quality: PASS
- Notes: Cross-model Opus 5.6 blind audit found 1 P0 + 3 P1 + 4 P2; all fixed; unmodified blind probe flipped 2F/2P to 4/4 PASS (620dc6368b49682a) and promoted; 154 src files 0 soft warnings (max 692 lines) and 0 cycles; Roundtable v76 (Opus 5.6 x Fable 5.2 x Neon) unanimous GO.
<!-- SPECRULE:REVIEW:END -->
