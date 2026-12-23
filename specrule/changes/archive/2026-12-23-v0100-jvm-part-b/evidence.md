# Verification Evidence: v0100-jvm-part-b

### Adversarial Probe Receipt — 2026-12-23T04:10:10.639Z
- Code Fingerprint: `995034b692225e38` (unchanged before/after probe)
- Probe Hash: `b275b439b24915e2` | Cases: 4 | Assertions: 10 | Result: **FAIL** (exit 1, 4828ms)
- Files: specrule/changes/v0100-jvm-part-b/.probes/__sr_probe_v0100_part_b_sec.test.ts
```text
[36m [2m❯[22m specrule/changes/v0100-jvm-part-b/.probes/__sr_probe_v0100_part_b_sec.test.ts:[2m150:59[22m[39m
    [90m148|[39m     fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2), …
    [90m149|[39m     const verEmpty = spawnSync(process.execPath, [scriptAbs, '--verify…
    [90m150|[39m     expect([verTrav.status !== 0, verEmpty.status !== 0]).toEqual([tru…
    [90m   |[39m                                                           [31m^[39m
    [90m151|[39m   })[33m;[39m
    [90m152|[39m })[33m;[39m

[31m[2m⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯[4/4]⎯[22m[39m


[2m Test Files [22m [1m[31m1 failed[39m[22m[90m (1)[39m
[2m      Tests [22m [1m[31m4 failed[39m[22m[90m (4)[39m
[2m   Start at [22m 12:10:06
[2m   Duration [22m 3.76s[2m (tests 46%, import 34%, transform 19%)[22m
```

### Adversarial Probe Receipt — 2026-12-23T04:16:03.533Z
- Code Fingerprint: `20ec980ca5079ade` (unchanged before/after probe)
- Probe Hash: `b275b439b24915e2` | Cases: 4 | Assertions: 10 | Result: **PASS** (exit 0, 3110ms)
- Files: specrule/changes/v0100-jvm-part-b/.probes/__sr_probe_v0100_part_b_sec.test.ts
```text
[1m[30m[46m RUN [49m[39m[22m [36mv5.1.2 [39m[90mF:/ZcodeProject/SpecRule[39m

 [32m✓[39m specrule/changes/v0100-jvm-part-b/.probes/__sr_probe_v0100_part_b_sec.test.ts [2m([22m[2m4 tests[22m[2m)[22m[33m 1505[2mms[22m[39m
   [32m✓[39m v0100-jvm-part-b blind adversarial security probes [2m(4)[22m
     [33m[2m✓[22m[39m [S2] rejects tampered Level-2 sandbox manifest with empty checksums and ../ path traversal[33m 1296[2mms[22m[39m

[2m Test Files [22m [1m[32m1 passed[39m[22m[90m (1)[39m
[2m      Tests [22m [1m[32m4 passed[39m[22m[90m (4)[39m
[2m   Start at [22m 12:16:01
[2m   Duration [22m 2.08s[2m (tests 78%, import 12%, transform 10%)[22m
```

### Adversarial Probe Receipt — 2026-12-23T04:17:03.072Z
- Code Fingerprint: `0bc4686e5e76d6c7` (unchanged before/after probe)
- Probe Hash: `b275b439b24915e2` | Cases: 4 | Assertions: 10 | Result: **PASS** (exit 0, 2878ms)
- Files: specrule/changes/v0100-jvm-part-b/.probes/__sr_probe_v0100_part_b_sec.test.ts
```text
[1m[30m[46m RUN [49m[39m[22m [36mv5.1.2 [39m[90mF:/ZcodeProject/SpecRule[39m

 [32m✓[39m specrule/changes/v0100-jvm-part-b/.probes/__sr_probe_v0100_part_b_sec.test.ts [2m([22m[2m4 tests[22m[2m)[22m[33m 1461[2mms[22m[39m
   [32m✓[39m v0100-jvm-part-b blind adversarial security probes [2m(4)[22m
     [33m[2m✓[22m[39m [S2] rejects tampered Level-2 sandbox manifest with empty checksums and ../ path traversal[33m 1230[2mms[22m[39m

[2m Test Files [22m [1m[32m1 passed[39m[22m[90m (1)[39m
[2m      Tests [22m [1m[32m4 passed[39m[22m[90m (4)[39m
[2m   Start at [22m 12:17:01
[2m   Duration [22m 1.83s[2m (tests 87%, import 7%, transform 6%)[22m
```

### Adversarial Probe Receipt — 2026-12-23T04:20:44.309Z
- Code Fingerprint: `479f7327e597c144` (unchanged before/after probe)
- Probe Hash: `b275b439b24915e2` | Cases: 4 | Assertions: 10 | Result: **PASS** (exit 0, 3113ms)
- Files: specrule/changes/v0100-jvm-part-b/.probes/__sr_probe_v0100_part_b_sec.test.ts
```text
[1m[30m[46m RUN [49m[39m[22m [36mv5.1.2 [39m[90mF:/ZcodeProject/SpecRule[39m

 [32m✓[39m specrule/changes/v0100-jvm-part-b/.probes/__sr_probe_v0100_part_b_sec.test.ts [2m([22m[2m4 tests[22m[2m)[22m[33m 1551[2mms[22m[39m
   [32m✓[39m v0100-jvm-part-b blind adversarial security probes [2m(4)[22m
     [33m[2m✓[22m[39m [S2] rejects tampered Level-2 sandbox manifest with empty checksums and ../ path traversal[33m 1307[2mms[22m[39m

[2m Test Files [22m [1m[32m1 passed[39m[22m[90m (1)[39m
[2m      Tests [22m [1m[32m4 passed[39m[22m[90m (4)[39m
[2m   Start at [22m 12:20:42
[2m   Duration [22m 2.08s[2m (tests 80%, import 10%, transform 10%)[22m
```

<!-- Machine-parsed section: keep headings and PASS/FAIL labels in English -->
### Verification Run — 2026-12-23T04:23:52.855Z
- Spec Validation: PASS (0 issue(s))
- Workspace Fingerprint: `479f7327e597c144`
- **Test** (`npm test`): **PASS** (exit 0, 125117ms)
```text
     [33m[2m✓[22m[39m [M2] excludes subdir specrule & dist from review brief while keeping src/dist and auditing sibling-package strict risk[33m 12374[2mms[22m[39m
     [33m[2m✓[22m[39m [M3] computes Diff-to-Test accurately for merged, uncommitted, renamed, and non-ASCII test files without false DELETED[33m 16924[2mms[22m[39m
     [33m[2m✓[22m[39m [M4] snapshots only dirty subdir tests at RED and fails closed on relative slice path or corrupt primary metadata[33m 6342[2mms[22m[39m
     [33m[2m✓[22m[39m [M5] binds contractTests cleanly on archive, prunes dead worktreeSlices, and preserves legacy prefixed contract compatibility[33m 19399[2mms[22m[39m
     [33m[2m✓[22m[39m [M1] [M2] [M3] [M5] locks blind-probe regression guards (leading wildcard sibling block, untracked sibling risk, post-merge rename, relPrefix/dot-slice polish)[33m 12192[2mms[22m[39m
     [33m[2m✓[22m[39m [R1] [R2] [R3] prevents long-path stat .specrule.yaml leaks, binds trace-mapped contractTests after committed-RED slice merge, and scopes committed RED snapshots[33m 8328[2mms[22m[39m
 [32m✓[39m tests/verify-and-diff.test.ts [2m([22m[2m6 tests[22m[2m)[22m[33m 20916[2mms[22m[39m
   [32m✓[39m diff preview, content-tree fingerprinting & deterministic verifier [2m(6)[22m
     [33m[2m✓[22m[39m executes verification commands, rejects zero-command runs, and enforces streaming hang detection + CPU liveness + maxTimeoutMs[33m 16539[2mms[22m[39m
     [33m[2m✓[22m[39m content-tree fingerprint survives git add, git commit, and tasks.md checkoff, yet catches Chinese filename, spec, config, and non-Git edits[33m 4060[2mms[22m[39m

[2m Test Files [22m [1m[32m62 passed[39m[22m[90m (62)[39m
[2m      Tests [22m [1m[32m316 passed[39m[22m[2m | [22m[33m5 skipped[39m[90m (321)[39m
[2m   Start at [22m 12:21:43
[2m   Duration [22m 120.63s[2m (tests 99%, import 1%)[22m
```
- **Lint** (`npm run typecheck`): **PASS** (exit 0, 3590ms)
```text
> specrule@0.10.0 typecheck
> tsc --noEmit
```
- **Build** (`npm run build`): **PASS** (exit 0, 4781ms)
```text
> specrule@0.10.0 build
> tsc -p tsconfig.json
```

<!-- SPECRULE:REVIEW:START -->
### Two-Stage Review Record — 2026-12-23T04:23:56.018Z
- Workspace Fingerprint: `479f7327e597c144`
- Artifacts Fingerprint: `9b53ed63bdfaadf8`
- Review Tier: `strict` (computed: `strict`, reviewer: `subagent`)
- Stage 1 Spec Compliance: PASS
- Stage 2 Code Quality: PASS
- Notes: Roundtable v68 unanimous conditional GO (Opus 5.6 + Fable 5.2 + Neon, gated on 5/5 3-OS CI green); blind audit B Probe Hash b275b439b24915e2 verified 4/4 PASS (10/10); 6 P0 + 2 P1 + 3 P2 + v68 R1 fingerprint/dry-run/Windows-backslash/subproject-stdout/git-sandbox-isolation fixes verified.
<!-- SPECRULE:REVIEW:END -->
