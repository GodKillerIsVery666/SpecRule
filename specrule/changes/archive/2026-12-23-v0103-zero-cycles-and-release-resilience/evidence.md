# Verification Evidence: v0103-zero-cycles-and-release-resilience

### Adversarial Probe Receipt — 2026-12-23T08:32:33.372Z
- Code Fingerprint: `16e01fad714994ae` (unchanged before/after probe)
- Probe Hash: `b0523694f4a4a810` | Cases: 4 | Assertions: 11 | Result: **FAIL** (exit 1, 2141ms)
- Files: specrule/changes/v0103-zero-cycles-and-release-resilience/.probes/__sr_probe_v0103_guards.test.ts
```text
[36m [2m❯[22m specrule/changes/v0103-zero-cycles-and-release-resilience/.probes/__sr_probe_v0103_guards.test.ts:[2m116:52[22m[39m
    [90m114|[39m     const multiLineGate = String(gateStep?.run ?? '').trim().split('\n…
    [90m115|[39m     [35mconst[39m gateSafeOnWin [33m=[39m [33m![39mmultiLineGate [33m||[39m gateStep[33m?.[39mshell [33m===[39m [32m'bash'[39m[33m;[39m
    [90m116|[39m     [34mexpect[39m({ waitStateAfterRetry[33m,[39m gateSafeOnWin })[33m.[39m[34mtoEqual[39m({
    [90m   |[39m                                                    [31m^[39m
    [90m117|[39m       waitStateAfterRetry[33m:[39m [32m'CLEAR'[39m[33m,[39m
    [90m118|[39m       gateSafeOnWin[33m:[39m [35mtrue[39m

[31m[2m⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯[3/3]⎯[22m[39m


[2m Test Files [22m [1m[31m1 failed[39m[22m[90m (1)[39m
[2m      Tests [22m [1m[31m3 failed[39m[22m[2m | [22m[1m[32m1 passed[39m[22m[90m (4)[39m
[2m   Start at [22m 16:32:32
[2m   Duration [22m 736ms[2m (tests 49%, import 29%, transform 20%, worker 2%)[22m
```

### Adversarial Probe Receipt — 2026-12-23T08:35:22.238Z
- Code Fingerprint: `f216d49bba09cfef` (unchanged before/after probe)
- Probe Hash: `b0523694f4a4a810` | Cases: 4 | Assertions: 11 | Result: **FAIL** (exit 1, 2446ms)
- Files: specrule/changes/v0103-zero-cycles-and-release-resilience/.probes/__sr_probe_v0103_guards.test.ts
```text
[36m [2m❯[22m specrule/changes/v0103-zero-cycles-and-release-resilience/.probes/__sr_probe_v0103_guards.test.ts:[2m39:31[22m[39m
    [90m 37|[39m     [34mexpect[39m(res[33m.[39mok)[33m.[39m[34mtoBe[39m([35mfalse[39m)[33m;[39m
    [90m 38|[39m     [34mexpect[39m(res[33m.[39mcaseMismatches[33m.[39mlength)[33m.[39m[34mtoBeGreaterThan[39m([34m0[39m)[33m;[39m
    [90m 39|[39m     [34mexpect[39m(res[33m.[39mcycles[33m.[39mlength)[33m.[39m[34mtoBeGreaterThan[39m([34m0[39m)[33m;[39m
    [90m   |[39m                               [31m^[39m
    [90m 40|[39m   })[33m;[39m
    [90m 41|[39m

[31m[2m⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯[1/1]⎯[22m[39m


[2m Test Files [22m [1m[31m1 failed[39m[22m[90m (1)[39m
[2m      Tests [22m [1m[31m1 failed[39m[22m[2m | [22m[1m[32m3 passed[39m[22m[90m (4)[39m
[2m   Start at [22m 16:35:20
[2m   Duration [22m 965ms[2m (import 52%, tests 26%, transform 21%, worker 1%)[22m
```

### Adversarial Probe Receipt — 2026-12-23T08:36:13.874Z
- Code Fingerprint: `016f1f84cf6eef90` (unchanged before/after probe)
- Probe Hash: `b0523694f4a4a810` | Cases: 4 | Assertions: 11 | Result: **PASS** (exit 0, 2496ms)
- Files: specrule/changes/v0103-zero-cycles-and-release-resilience/.probes/__sr_probe_v0103_guards.test.ts
```text
[1m[30m[46m RUN [49m[39m[22m [36mv5.1.2 [39m[90mF:/ZcodeProject/SpecRule[39m

 [32m✓[39m specrule/changes/v0103-zero-cycles-and-release-resilience/.probes/__sr_probe_v0103_guards.test.ts [2m([22m[2m4 tests[22m[2m)[22m[32m 210[2mms[22m[39m

[2m Test Files [22m [1m[32m1 passed[39m[22m[90m (1)[39m
[2m      Tests [22m [1m[32m4 passed[39m[22m[90m (4)[39m
[2m   Start at [22m 16:36:12
[2m   Duration [22m 965ms[2m (import 53%, tests 27%, transform 19%, worker 1%)[22m
```

<!-- Machine-parsed section: keep headings and PASS/FAIL labels in English -->
### Verification Run — 2026-12-23T08:39:26.344Z
- Spec Validation: PASS (0 issue(s))
- Workspace Fingerprint: `6500ed95ef1539b9`
- **Test** (`npm test`): **FAIL** (exit 1, 144124ms)
```text
[36m [2m❯[22m tests/probe-v0103-zero-cycles-and-release-resilience-v0103_guards.test.ts:[2m88:23[22m[39m
    [90m 86|[39m
    [90m 87|[39m   it('[S4] Invariant: release.yml parses validly, preserves 3-OS gate,…
    [90m 88|[39m     const relRaw = fs.readFileSync(path.join(REPO_ROOT, '.github/workf…
    [90m   |[39m                       [31m^[39m
    [90m 89|[39m     const ciRaw = fs.readFileSync(path.join(REPO_ROOT, '.github/workfl…
    [90m 90|[39m     [35mconst[39m relDoc [33m=[39m [33mYAML[39m[33m.[39m[34mparseDocument[39m(relRaw)[33m;[39m

[31m[2m⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯[1/1]⎯[22m[39m


[2m Test Files [22m [1m[31m1 failed[39m[22m[2m | [22m[1m[32m65 passed[39m[22m[90m (66)[39m
[2m      Tests [22m [1m[31m1 failed[39m[22m[2m | [22m[1m[32m328 passed[39m[22m[2m | [22m[33m5 skipped[39m[90m (334)[39m
[2m   Start at [22m 16:36:58
[2m   Duration [22m 136.83s[2m (tests 99%, import 1%)[22m
```
- **Lint** (`npm run typecheck`): **PASS** (exit 0, 5188ms)
```text
> specrule@0.10.3 typecheck
> tsc --noEmit
```
- **Build** (`npm run build`): **PASS** (exit 0, 6104ms)
```text
> specrule@0.10.3 build
> tsc -p tsconfig.json
```

<!-- Machine-parsed section: keep headings and PASS/FAIL labels in English -->
### Verification Run — 2026-12-23T08:42:03.481Z
- Spec Validation: PASS (0 issue(s))
- Workspace Fingerprint: `f42b71e2740cbb72`
- **Test** (`npm test`): **PASS** (exit 0, 117421ms)
```text
     [33m[2m✓[22m[39m [M2] excludes subdir specrule & dist from review brief while keeping src/dist and auditing sibling-package strict risk[33m 10133[2mms[22m[39m
     [33m[2m✓[22m[39m [M3] computes Diff-to-Test accurately for merged, uncommitted, renamed, and non-ASCII test files without false DELETED[33m 16006[2mms[22m[39m
     [33m[2m✓[22m[39m [M4] snapshots only dirty subdir tests at RED and fails closed on relative slice path or corrupt primary metadata[33m 5581[2mms[22m[39m
     [33m[2m✓[22m[39m [M5] binds contractTests cleanly on archive, prunes dead worktreeSlices, and preserves legacy prefixed contract compatibility[33m 15895[2mms[22m[39m
     [33m[2m✓[22m[39m [M1] [M2] [M3] [M5] locks blind-probe regression guards (leading wildcard sibling block, untracked sibling risk, post-merge rename, relPrefix/dot-slice polish)[33m 12635[2mms[22m[39m
     [33m[2m✓[22m[39m [R1] [R2] [R3] prevents long-path stat .specrule.yaml leaks, binds trace-mapped contractTests after committed-RED slice merge, and scopes committed RED snapshots[33m 7753[2mms[22m[39m
 [32m✓[39m tests/verify-and-diff.test.ts [2m([22m[2m6 tests[22m[2m)[22m[33m 20564[2mms[22m[39m
   [32m✓[39m diff preview, content-tree fingerprinting & deterministic verifier [2m(6)[22m
     [33m[2m✓[22m[39m executes verification commands, rejects zero-command runs, and enforces streaming hang detection + CPU liveness + maxTimeoutMs[33m 16505[2mms[22m[39m
     [33m[2m✓[22m[39m content-tree fingerprint survives git add, git commit, and tasks.md checkoff, yet catches Chinese filename, spec, config, and non-Git edits[33m 3684[2mms[22m[39m

[2m Test Files [22m [1m[32m66 passed[39m[22m[90m (66)[39m
[2m      Tests [22m [1m[32m329 passed[39m[22m[2m | [22m[33m5 skipped[39m[90m (334)[39m
[2m   Start at [22m 16:40:05
[2m   Duration [22m 110.77s[2m (tests 99%, import 1%)[22m
```
- **Lint** (`npm run typecheck`): **PASS** (exit 0, 2987ms)
```text
> specrule@0.10.3 typecheck
> tsc --noEmit
```
- **Build** (`npm run build`): **PASS** (exit 0, 4125ms)
```text
> specrule@0.10.3 build
> tsc -p tsconfig.json
```

### Adversarial Probe Receipt — 2026-12-23T08:42:08.332Z
- Code Fingerprint: `f42b71e2740cbb72` (unchanged before/after probe)
- Probe Hash: `b0523694f4a4a810` | Cases: 4 | Assertions: 11 | Result: **PASS** (exit 0, 1849ms)
- Files: specrule/changes/v0103-zero-cycles-and-release-resilience/.probes/__sr_probe_v0103_guards.test.ts
```text
[1m[30m[46m RUN [49m[39m[22m [36mv5.1.2 [39m[90mF:/ZcodeProject/SpecRule[39m

 [32m✓[39m specrule/changes/v0103-zero-cycles-and-release-resilience/.probes/__sr_probe_v0103_guards.test.ts [2m([22m[2m4 tests[22m[2m)[22m[32m 182[2mms[22m[39m

[2m Test Files [22m [1m[32m1 passed[39m[22m[90m (1)[39m
[2m      Tests [22m [1m[32m4 passed[39m[22m[90m (4)[39m
[2m   Start at [22m 16:42:07
[2m   Duration [22m 731ms[2m (import 53%, tests 32%, transform 15%, worker 1%)[22m
```

<!-- SPECRULE:REVIEW:START -->
### Two-Stage Review Record — 2026-12-23T08:43:34.569Z
- Workspace Fingerprint: `f42b71e2740cbb72`
- Artifacts Fingerprint: `9c955276fc7dcc0a`
- Review Tier: `strict` (computed: `strict`, reviewer: `subagent`)
- Stage 1 Spec Compliance: PASS
- Stage 2 Code Quality: PASS
- Notes: Roundtable v72 unanimous GO (Opus 5.6 x Fable 5.2 x Neon); blind audit 3 P0 + 4 P1 + 3 P2 all fixed and promoted (probe b0523694f4a4a810 flipped 3F/1P -> 4/4 PASS 11/11 assertions); 100% src/ 0 runtime cycles and 0 case mismatches (144 files, 836 imports); 66/66 suites PASS.
<!-- SPECRULE:REVIEW:END -->
