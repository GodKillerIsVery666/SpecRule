# Verification Evidence: v0101-trae-verified

<!-- Machine-parsed section: keep headings and PASS/FAIL labels in English -->
### Verification Run — 2026-12-23T06:45:41.832Z
- Spec Validation: PASS (0 issue(s))
- Workspace Fingerprint: `bdc0707656c70eac`
- **Test** (`npm test`): **FAIL** (exit 1, 129359ms)
```text
[36m [2m❯[22m tests/v080-stability-and-dx.test.ts:[2m320:22[22m[39m
    [90m318|[39m     const verified = parsed.tools.filter((t) => t.maturity === 'verifi…
    [90m319|[39m     const community = parsed.tools.filter((t) => t.maturity === 'commu…
    [90m320|[39m     [34mexpect[39m(verified)[33m.[39m[34mtoHaveLength[39m([34m5[39m)[33m;[39m
    [90m   |[39m                      [31m^[39m
    [90m321|[39m     [34mexpect[39m(community)[33m.[39m[34mtoHaveLength[39m([34m19[39m)[33m;[39m
    [90m322|[39m     [34mexpect[39m(verified[33m.[39m[34mevery[39m((t) [33m=>[39m t[33m.[39mexperimental [33m===[39m [35mfalse[39m))[33m.[39m[34mtoBe[39m([35mtrue[39m)[33m;[39m

[31m[2m⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯[1/1]⎯[22m[39m


[2m Test Files [22m [1m[31m1 failed[39m[22m[2m | [22m[1m[32m62 passed[39m[22m[90m (63)[39m
[2m      Tests [22m [1m[31m1 failed[39m[22m[2m | [22m[1m[32m317 passed[39m[22m[2m | [22m[33m5 skipped[39m[90m (323)[39m
[2m   Start at [22m 14:43:26
[2m   Duration [22m 124.61s[2m (tests 99%, import 1%)[22m
```
- **Lint** (`npm run typecheck`): **PASS** (exit 0, 4791ms)
```text
> specrule@0.10.1 typecheck
> tsc --noEmit
```
- **Build** (`npm run build`): **PASS** (exit 0, 5739ms)
```text
> specrule@0.10.1 build
> tsc -p tsconfig.json
```

<!-- Machine-parsed section: keep headings and PASS/FAIL labels in English -->
### Verification Run — 2026-12-23T06:48:15.321Z
- Spec Validation: PASS (0 issue(s))
- Workspace Fingerprint: `280ab0fcbf8eff3a`
- **Test** (`npm test`): **PASS** (exit 0, 118610ms)
```text
     [33m[2m✓[22m[39m [M3] computes Diff-to-Test accurately for merged, uncommitted, renamed, and non-ASCII test files without false DELETED[33m 13770[2mms[22m[39m
     [33m[2m✓[22m[39m [M4] snapshots only dirty subdir tests at RED and fails closed on relative slice path or corrupt primary metadata[33m 5522[2mms[22m[39m
     [33m[2m✓[22m[39m [M5] binds contractTests cleanly on archive, prunes dead worktreeSlices, and preserves legacy prefixed contract compatibility[33m 16609[2mms[22m[39m
     [33m[2m✓[22m[39m [M1] [M2] [M3] [M5] locks blind-probe regression guards (leading wildcard sibling block, untracked sibling risk, post-merge rename, relPrefix/dot-slice polish)[33m 12267[2mms[22m[39m
     [33m[2m✓[22m[39m [R1] [R2] [R3] prevents long-path stat .specrule.yaml leaks, binds trace-mapped contractTests after committed-RED slice merge, and scopes committed RED snapshots[33m 9225[2mms[22m[39m
 [32m✓[39m tests/verify-and-diff.test.ts [2m([22m[2m6 tests[22m[2m)[22m[33m 21363[2mms[22m[39m
   [32m✓[39m diff preview, content-tree fingerprinting & deterministic verifier [2m(6)[22m
     [33m[2m✓[22m[39m previews Delta Spec merge diffs against existing living specs without mutating files[33m 317[2mms[22m[39m
     [33m[2m✓[22m[39m executes verification commands, rejects zero-command runs, and enforces streaming hang detection + CPU liveness + maxTimeoutMs[33m 16560[2mms[22m[39m
     [33m[2m✓[22m[39m content-tree fingerprint survives git add, git commit, and tasks.md checkoff, yet catches Chinese filename, spec, config, and non-Git edits[33m 4418[2mms[22m[39m

[2m Test Files [22m [1m[32m63 passed[39m[22m[90m (63)[39m
[2m      Tests [22m [1m[32m318 passed[39m[22m[2m | [22m[33m5 skipped[39m[90m (323)[39m
[2m   Start at [22m 14:46:13
[2m   Duration [22m 111.81s[2m (tests 99%, import 1%)[22m
```
- **Lint** (`npm run typecheck`): **PASS** (exit 0, 4374ms)
```text
> specrule@0.10.1 typecheck
> tsc --noEmit
```
- **Build** (`npm run build`): **PASS** (exit 0, 5775ms)
```text
> specrule@0.10.1 build
> tsc -p tsconfig.json
```

<!-- SPECRULE:REVIEW:START -->
### Two-Stage Review Record — 2026-12-23T06:48:19.134Z
- Workspace Fingerprint: `280ab0fcbf8eff3a`
- Artifacts Fingerprint: `c40fe0c63ceda453`
- Review Tier: `standard` (computed: `standard`, reviewer: `host`)
- Stage 1 Spec Compliance: PASS
- Stage 2 Code Quality: PASS
- Notes: Roundtable v69 unanimous GO (Opus 5.6 + Fable 5.2 + Neon); real-device Trae CN 3.4.18 Level-2 sandbox verified (23/23 SHA-256 valid, user rule intact, STRONG RED receipt & archived quota-overdraw-redgreen); trae promoted to verified (6 verified core + 18 community).
<!-- SPECRULE:REVIEW:END -->
