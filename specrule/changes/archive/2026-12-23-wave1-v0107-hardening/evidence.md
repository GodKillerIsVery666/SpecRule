# Verification Evidence: wave1-v0107-hardening

<!-- Machine-parsed section: keep headings and PASS/FAIL labels in English -->
### Verification Run — 2026-12-23T11:20:58.887Z
- Spec Validation: PASS (0 issue(s))
- Workspace Fingerprint: `812ca582ef23a1b9`
- **Test** (`npm test`): **FAIL** (exit 1, 143398ms)
```text
[36m [2m❯[22m tests/v062-monorepo-paths.test.ts:[2m700:55[22m[39m
    [90m698|[39m     [34marchiveChange[39m(pkgRoot[33m,[39m changeId[33m,[39m { force[33m:[39m [35mtrue[39m })[33m;[39m
    [90m699|[39m     [35mconst[39m idx [33m=[39m [34mloadSpecIndex[39m(pkgRoot)[33m;[39m
    [90m700|[39m     [34mexpect[39m(idx[33m.[39mcapabilities[[32m'ledger'[39m][33m?.[39mcontractTests)[33m.[39m[34mtoEqual[39m([
    [90m   |[39m                                                       [31m^[39m
    [90m701|[39m       { file: 'tests/committed-fee.test.mjs', baselineTestCount: 2, co…
    [90m702|[39m     ])[33m;[39m

[31m[2m⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯[4/4]⎯[22m[39m


[2m Test Files [22m [1m[31m3 failed[39m[22m[2m | [22m[1m[32m70 passed[39m[22m[90m (73)[39m
[2m      Tests [22m [1m[31m4 failed[39m[22m[2m | [22m[1m[32m360 passed[39m[22m[2m | [22m[33m5 skipped[39m[90m (369)[39m
[2m   Start at [22m 19:18:31
[2m   Duration [22m 138.77s[2m (tests 99%, import 1%)[22m
```
- **Lint** (`npm run typecheck`): **PASS** (exit 0, 3580ms)
```text
> specrule@0.10.6 typecheck
> tsc --noEmit
```
- **Build** (`npm run build`): **PASS** (exit 0, 4587ms)
```text
> specrule@0.10.6 build
> tsc -p tsconfig.json
```

### Adversarial Probe Receipt — 2026-12-23T11:28:11.854Z
- Code Fingerprint: `d0d9e6b0f7183330` (unchanged before/after probe)
- Probe Hash: `4aca39cf69cba9f6` | Cases: 4 | Assertions: 12 | Result: **FAIL** (exit 1, 2756ms)
- Files: specrule/changes/wave1-v0107-hardening/.probes/__sr_probe_v0107_blind_audit.test.ts
```text
[36m [2m❯[22m specrule/changes/wave1-v0107-hardening/.probes/__sr_probe_v0107_blind_audit.test.ts:[2m49:23[22m[39m
    [90m 47|[39m     const csFiveClose = 'var s = """"hello"""""; // strip_me\nvar ok =…
    [90m 48|[39m     const csOut = stripCommentsPreservingLiterals(csFiveClose, 'c-fami…
    [90m 49|[39m     [34mexpect[39m(csOut)[33m.[39mnot[33m.[39m[34mtoContain[39m([32m'strip_me'[39m)[33m;[39m
    [90m   |[39m                       [31m^[39m
    [90m 50|[39m     [34mexpect[39m(csOut)[33m.[39m[34mtoContain[39m([32m'var ok = 1;'[39m)[33m;[39m
    [90m 51|[39m

[31m[2m⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯[4/4]⎯[22m[39m


[2m Test Files [22m [1m[31m1 failed[39m[22m[90m (1)[39m
[2m      Tests [22m [1m[31m4 failed[39m[22m[90m (4)[39m
[2m   Start at [22m 19:28:09
[2m   Duration [22m 1.71s[2m (import 65%, transform 33%, tests 1%)[22m
```

### Adversarial Probe Receipt — 2026-12-23T11:30:12.892Z
- Code Fingerprint: `4f4d14dc1eb23c67` (unchanged before/after probe)
- Probe Hash: `4aca39cf69cba9f6` | Cases: 4 | Assertions: 12 | Result: **PASS** (exit 0, 1904ms)
- Files: specrule/changes/wave1-v0107-hardening/.probes/__sr_probe_v0107_blind_audit.test.ts
```text
[1m[30m[46m RUN [49m[39m[22m [36mv5.1.2 [39m[90mF:/ZcodeProject/SpecRule[39m

 [32m✓[39m specrule/changes/wave1-v0107-hardening/.probes/__sr_probe_v0107_blind_audit.test.ts [2m([22m[2m4 tests[22m[2m)[22m[32m 126[2mms[22m[39m

[2m Test Files [22m [1m[32m1 passed[39m[22m[90m (1)[39m
[2m      Tests [22m [1m[32m4 passed[39m[22m[90m (4)[39m
[2m   Start at [22m 19:30:11
[2m   Duration [22m 753ms[2m (import 44%, transform 34%, tests 21%, worker 1%)[22m
```

### Adversarial Probe Receipt — 2026-12-23T11:31:40.777Z
- Code Fingerprint: `2498838f26f178c5` (unchanged before/after probe)
- Probe Hash: `4aca39cf69cba9f6` | Cases: 4 | Assertions: 12 | Result: **PASS** (exit 0, 1479ms)
- Files: specrule/changes/wave1-v0107-hardening/.probes/__sr_probe_v0107_blind_audit.test.ts
```text
[1m[30m[46m RUN [49m[39m[22m [36mv5.1.2 [39m[90mF:/ZcodeProject/SpecRule[39m

 [32m✓[39m specrule/changes/wave1-v0107-hardening/.probes/__sr_probe_v0107_blind_audit.test.ts [2m([22m[2m4 tests[22m[2m)[22m[32m 157[2mms[22m[39m

[2m Test Files [22m [1m[32m1 passed[39m[22m[90m (1)[39m
[2m      Tests [22m [1m[32m4 passed[39m[22m[90m (4)[39m
[2m   Start at [22m 19:31:39
[2m   Duration [22m 528ms[2m (tests 43%, import 30%, transform 26%, worker 1%)[22m
```

<!-- Machine-parsed section: keep headings and PASS/FAIL labels in English -->
### Verification Run — 2026-12-23T11:34:13.662Z
- Spec Validation: PASS (0 issue(s))
- Workspace Fingerprint: `2498838f26f178c5`
- **Test** (`npm test`): **PASS** (exit 0, 144257ms)
```text
     [33m[2m✓[22m[39m [M1] [M2] [M3] [M5] locks blind-probe regression guards (leading wildcard sibling block, untracked sibling risk, post-merge rename, relPrefix/dot-slice polish)[33m 16976[2mms[22m[39m
     [33m[2m✓[22m[39m [R1] [R2] [R3] prevents long-path stat .specrule.yaml leaks, binds trace-mapped contractTests after committed-RED slice merge, and scopes committed RED snapshots[33m 11190[2mms[22m[39m
 [32m✓[39m tests/verify-and-diff.test.ts [2m([22m[2m6 tests[22m[2m)[22m[33m 21493[2mms[22m[39m
   [32m✓[39m diff preview, content-tree fingerprinting & deterministic verifier [2m(6)[22m
     [33m[2m✓[22m[39m executes verification commands, rejects zero-command runs, and enforces streaming hang detection + CPU liveness + maxTimeoutMs[33m 17007[2mms[22m[39m
     [33m[2m✓[22m[39m content-tree fingerprint survives git add, git commit, and tasks.md checkoff, yet catches Chinese filename, spec, config, and non-Git edits[33m 4216[2mms[22m[39m
 [32m✓[39m tests/v0105-legacy-syntax-longevity.test.ts [2m([22m[2m4 tests[22m[2m)[22m[33m 84922[2mms[22m[39m
   [32m✓[39m v0.10.5 legacy syntax hardening, Week-3 longevity guards & multi-module manual-cmd advisor [2m(4)[22m
     [33m[2m✓[22m[39m [S3] passes 30-consecutive-archive Week-3 longevity stress test with bounded context injection, deduplicated invariants, preserved contractTests, and read-only doctor bloat warning[33m 82310[2mms[22m[39m
     [33m[2m✓[22m[39m [S4] generates read-only copy-paste multi-module manual-cmd YAML snippets (Maven, Gradle, C#, C++) without touching config.yaml or false-triggering single-module repos[33m 2519[2mms[22m[39m

[2m Test Files [22m [1m[32m74 passed[39m[22m[90m (74)[39m
[2m      Tests [22m [1m[32m368 passed[39m[22m[2m | [22m[33m5 skipped[39m[90m (373)[39m
[2m   Start at [22m 19:31:46
[2m   Duration [22m 139.13s[2m (tests 99%, import 1%)[22m
```
- **Lint** (`npm run typecheck`): **PASS** (exit 0, 3476ms)
```text
> specrule@0.10.7 typecheck
> tsc --noEmit
```
- **Build** (`npm run build`): **PASS** (exit 0, 4576ms)
```text
> specrule@0.10.7 build
> tsc -p tsconfig.json
```

<!-- SPECRULE:REVIEW:START -->
### Two-Stage Review Record — 2026-12-23T11:36:05.775Z
- Workspace Fingerprint: `2498838f26f178c5`
- Artifacts Fingerprint: `298116ee2a0a80b5`
- Review Tier: `strict` (computed: `strict`, reviewer: `subagent`)
- Stage 1 Spec Compliance: PASS
- Stage 2 Code Quality: PASS
- Notes: Helium blind audit caught 12 real bugs (1 P0 ReDoS + 6 P1 + 5 P2); all fixed, unmodified probe 4aca39cf69cba9f6 flipped 4/4 FAIL->PASS and promoted; 74/74 suites, lint:size (0 soft warnings), lint:cycles (0 cycles), doctor green; 4-model roundtable v81 unanimous 4/4 GO.
<!-- SPECRULE:REVIEW:END -->
