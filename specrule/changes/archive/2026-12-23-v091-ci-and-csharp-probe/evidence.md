# Verification Evidence: v091-ci-and-csharp-probe

### Adversarial Probe Receipt — 2026-12-23T01:30:24.316Z
- Code Fingerprint: `9634bdc9f51cacb2` (unchanged before/after probe)
- Probe Hash: `21c35ad34caafc4e` | Cases: 4 | Assertions: 11 | Result: **FAIL** (exit 1, 2361ms)
- Files: specrule/changes/v091-ci-and-csharp-probe/.probes/__sr_probe_v091_security.test.ts
```text
[36m [2m❯[22m specrule/changes/v091-ci-and-csharp-probe/.probes/__sr_probe_v091_security.test.ts:[2m124:87[22m[39m
    [90m122|[39m     ][33m.[39m[34mjoin[39m([32m'\n'[39m)[33m;[39m
    [90m123|[39m
    [90m124|[39m     expect(probeReferencesProdCode(verbatimSpoof, undefined, 'SrProbeS…
    [90m   |[39m                                                                                       [31m^[39m
    [90m125|[39m     expect(probeReferencesProdCode(testNamespaceOnly, undefined, 'SrPr…
    [90m126|[39m       [35mfalse[39m

[31m[2m⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯[4/4]⎯[22m[39m


[2m Test Files [22m [1m[31m1 failed[39m[22m[90m (1)[39m
[2m      Tests [22m [1m[31m4 failed[39m[22m[90m (4)[39m
[2m   Start at [22m 09:30:22
[2m   Duration [22m 1.32s[2m (import 63%, transform 35%, tests 2%)[22m
```

### Adversarial Probe Receipt — 2026-12-23T01:36:02.855Z
- Code Fingerprint: `b736e978a0170aff` (unchanged before/after probe)
- Probe Hash: `21c35ad34caafc4e` | Cases: 4 | Assertions: 11 | Result: **PASS** (exit 0, 1561ms)
- Files: specrule/changes/v091-ci-and-csharp-probe/.probes/__sr_probe_v091_security.test.ts
```text
[1m[30m[46m RUN [49m[39m[22m [36mv5.1.2 [39m[90mF:/ZcodeProject/SpecRule[39m

 [32m✓[39m specrule/changes/v091-ci-and-csharp-probe/.probes/__sr_probe_v091_security.test.ts [2m([22m[2m4 tests[22m[2m)[22m[32m 14[2mms[22m[39m

[2m Test Files [22m [1m[32m1 passed[39m[22m[90m (1)[39m
[2m      Tests [22m [1m[32m4 passed[39m[22m[90m (4)[39m
[2m   Start at [22m 09:36:02
[2m   Duration [22m 558ms[2m (import 52%, transform 43%, tests 3%, worker 1%)[22m
```

### Adversarial Probe Receipt — 2026-12-23T01:38:01.599Z
- Code Fingerprint: `bc5c9854292c1424` (unchanged before/after probe)
- Probe Hash: `21c35ad34caafc4e` | Cases: 4 | Assertions: 11 | Result: **PASS** (exit 0, 1502ms)
- Files: specrule/changes/v091-ci-and-csharp-probe/.probes/__sr_probe_v091_security.test.ts
```text
[1m[30m[46m RUN [49m[39m[22m [36mv5.1.2 [39m[90mF:/ZcodeProject/SpecRule[39m

 [32m✓[39m specrule/changes/v091-ci-and-csharp-probe/.probes/__sr_probe_v091_security.test.ts [2m([22m[2m4 tests[22m[2m)[22m[32m 12[2mms[22m[39m

[2m Test Files [22m [1m[32m1 passed[39m[22m[90m (1)[39m
[2m      Tests [22m [1m[32m4 passed[39m[22m[90m (4)[39m
[2m   Start at [22m 09:38:01
[2m   Duration [22m 357ms[2m (import 51%, transform 40%, tests 6%, worker 2%)[22m
```

<!-- Machine-parsed section: keep headings and PASS/FAIL labels in English -->
### Verification Run — 2026-12-23T01:40:46.303Z
- Spec Validation: PASS (0 issue(s))
- Workspace Fingerprint: `bc5c9854292c1424`
- **Test** (`npm test`): **FAIL** (exit 1, 117565ms)
```text
[36m [2m❯[22m tests/v061-probe-mounts-subagent.test.ts:[2m184:28[22m[39m
    [90m182|[39m     [35mconst[39m uncfg [33m=[39m [34mrunBin[39m([[32m'probe'[39m[33m,[39m [32m'cs-auth'[39m][33m,[39m repo)[33m;[39m
    [90m183|[39m     [34mexpect[39m(uncfg[33m.[39mstatus)[33m.[39mnot[33m.[39m[34mtoBe[39m([34m0[39m)[33m;[39m
    [90m184|[39m     [34mexpect[39m(uncfg[33m.[39mcombined)[33m.[39m[34mtoContain[39m([32m'PROBE_RUNNER_REQUIRED'[39m)[33m;[39m
    [90m   |[39m                            [31m^[39m
    [90m185|[39m     [34mexpect[39m(uncfg[33m.[39mcombined)[33m.[39m[34mtoContain[39m([32m'probeTargetDir'[39m)[33m;[39m
    [90m186|[39m     [34mexpect[39m(uncfg[33m.[39mcombined)[33m.[39m[34mtoContain[39m([32m'--tier standard'[39m)[33m;[39m

[31m[2m⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯[1/1]⎯[22m[39m


[2m Test Files [22m [1m[31m1 failed[39m[22m[2m | [22m[1m[32m55 passed[39m[22m[90m (56)[39m
[2m      Tests [22m [1m[31m1 failed[39m[22m[2m | [22m[1m[32m293 passed[39m[22m[2m | [22m[33m3 skipped[39m[90m (297)[39m
[2m   Start at [22m 09:38:43
[2m   Duration [22m 112.69s[2m (tests 99%, import 1%)[22m
```
- **Lint** (`npm run typecheck`): **PASS** (exit 0, 4500ms)
```text
> specrule@0.9.1 typecheck
> tsc --noEmit
```
- **Build** (`npm run build`): **PASS** (exit 0, 5786ms)
```text
> specrule@0.9.1 build
> tsc -p tsconfig.json
```

### Adversarial Probe Receipt — 2026-12-23T01:42:04.690Z
- Code Fingerprint: `eb0a12e602ea5c88` (unchanged before/after probe)
- Probe Hash: `21c35ad34caafc4e` | Cases: 4 | Assertions: 11 | Result: **PASS** (exit 0, 1610ms)
- Files: specrule/changes/v091-ci-and-csharp-probe/.probes/__sr_probe_v091_security.test.ts
```text
[1m[30m[46m RUN [49m[39m[22m [36mv5.1.2 [39m[90mF:/ZcodeProject/SpecRule[39m

 [32m✓[39m specrule/changes/v091-ci-and-csharp-probe/.probes/__sr_probe_v091_security.test.ts [2m([22m[2m4 tests[22m[2m)[22m[32m 16[2mms[22m[39m

[2m Test Files [22m [1m[32m1 passed[39m[22m[90m (1)[39m
[2m      Tests [22m [1m[32m4 passed[39m[22m[90m (4)[39m
[2m   Start at [22m 09:42:03
[2m   Duration [22m 442ms[2m (import 47%, transform 44%, tests 6%, worker 2%)[22m
```

<!-- Machine-parsed section: keep headings and PASS/FAIL labels in English -->
### Verification Run — 2026-12-23T01:44:24.656Z
- Spec Validation: PASS (0 issue(s))
- Workspace Fingerprint: `eb0a12e602ea5c88`
- **Test** (`npm test`): **PASS** (exit 0, 110603ms)
```text
     [33m[2m✓[22m[39m [M2] excludes subdir specrule & dist from review brief while keeping src/dist and auditing sibling-package strict risk[33m 8916[2mms[22m[39m
     [33m[2m✓[22m[39m [M3] computes Diff-to-Test accurately for merged, uncommitted, renamed, and non-ASCII test files without false DELETED[33m 12692[2mms[22m[39m
     [33m[2m✓[22m[39m [M4] snapshots only dirty subdir tests at RED and fails closed on relative slice path or corrupt primary metadata[33m 5116[2mms[22m[39m
     [33m[2m✓[22m[39m [M5] binds contractTests cleanly on archive, prunes dead worktreeSlices, and preserves legacy prefixed contract compatibility[33m 16971[2mms[22m[39m
     [33m[2m✓[22m[39m [M1] [M2] [M3] [M5] locks blind-probe regression guards (leading wildcard sibling block, untracked sibling risk, post-merge rename, relPrefix/dot-slice polish)[33m 11771[2mms[22m[39m
     [33m[2m✓[22m[39m [R1] [R2] [R3] prevents long-path stat .specrule.yaml leaks, binds trace-mapped contractTests after committed-RED slice merge, and scopes committed RED snapshots[33m 10080[2mms[22m[39m
 [32m✓[39m tests/verify-and-diff.test.ts [2m([22m[2m6 tests[22m[2m)[22m[33m 21322[2mms[22m[39m
   [32m✓[39m diff preview, content-tree fingerprinting & deterministic verifier [2m(6)[22m
     [33m[2m✓[22m[39m executes verification commands, rejects zero-command runs, and enforces streaming hang detection + CPU liveness + maxTimeoutMs[33m 16255[2mms[22m[39m
     [33m[2m✓[22m[39m content-tree fingerprint survives git add, git commit, and tasks.md checkoff, yet catches Chinese filename, spec, config, and non-Git edits[33m 4775[2mms[22m[39m

[2m Test Files [22m [1m[32m56 passed[39m[22m[90m (56)[39m
[2m      Tests [22m [1m[32m294 passed[39m[22m[2m | [22m[33m3 skipped[39m[90m (297)[39m
[2m   Start at [22m 09:42:31
[2m   Duration [22m 104.37s[2m (tests 99%, import 1%)[22m
```
- **Lint** (`npm run typecheck`): **PASS** (exit 0, 3958ms)
```text
> specrule@0.9.1 typecheck
> tsc --noEmit
```
- **Build** (`npm run build`): **PASS** (exit 0, 5004ms)
```text
> specrule@0.9.1 build
> tsc -p tsconfig.json
```

<!-- SPECRULE:REVIEW:START -->
### Two-Stage Review Record — 2026-12-23T01:44:28.309Z
- Workspace Fingerprint: `eb0a12e602ea5c88`
- Artifacts Fingerprint: `ddd2ddea1bcd8bee`
- Review Tier: `standard` (computed: `standard`, reviewer: `host`)
- Stage 1 Spec Compliance: PASS
- Stage 2 Code Quality: PASS
- Notes: v0.9.1: PR-scoped ci.yml concurrency + 5-job macOS Node 22 matrix, live 3-OS Go RED->GREEN + probe, hardened C# single-csproj native auto-probe (blind audit Probe Hash 21c35ad34caafc4e: 2 P0 + 5 P1 + 4 P2 fixed & locked), v0.7/v0.8->v0.9 upgrade compat tests, and two-level GUI IDE verification protocol + honest Trae CN Level-1 record
<!-- SPECRULE:REVIEW:END -->
