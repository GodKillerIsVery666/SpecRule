# Verification Evidence: v0140-rt-index-audit-and-hygiene

<!-- Machine-parsed section: keep headings and PASS/FAIL labels in English -->
### Verification Run — 2026-12-30T06:10:37.955Z
- Spec Validation: PASS (0 issue(s))
- Workspace Fingerprint: `4f23d4e187691dfe`
- **Test** (`npm test`): **FAIL** (exit 1, 155931ms)
```text
[31m[1mAssertionError[22m: expected 'propose' to be 'execute' // Object.is equality[39m

Expected: [32m"[7mexecut[27me"[39m
Received: [31m"[7mpropos[27me"[39m
...

[36m [2m❯[22m tests/cli.test.ts:[2m88:29[22m[39m
    [90m 86|[39m     }[33m;[39m
    [90m 87|[39m     [34mexpect[39m(phaseJson[33m.[39mchangeId)[33m.[39m[34mtoBe[39m([32m'add-search-api'[39m)[33m;[39m
    [90m 88|[39m     [34mexpect[39m(phaseJson[33m.[39mphase)[33m.[39m[34mtoBe[39m([32m'execute'[39m)[33m;[39m
    [90m   |[39m                             [31m^[39m
    [90m 89|[39m
    [90m 90|[39m     [90m// 3c. idempotent sync (twice in a row with exit 0)[39m

[31m[2m⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯[1/3]⎯[22m[39m

[41m[1m FAIL [22m[49m tests/v0131-w2-crucible-fixes.test.ts[2m > [22mv0.13.1-w2: MCP terminal handoff, spec-index keyword hygiene & W1 residual LOWs[2m > [22m[S3] spec-index filters generic stopwords/extensions and evicts deleted renamed paths from keywords
[31m[1mAssertionError[22m: expected [] to include 'src/discount.mjs'[39m
[36m [2m❯[22m tests/v0131-w2-crucible-fixes.test.ts:[2m159:27[22m[39m
    [90m157|[39m     [34mexpect[39m(entry[33m.[39mpaths)[33m.[39m[34mtoContain[39m([32m'src/promo-engine.mjs'[39m)[33m;[39m
    [90m158|[39m     [34mexpect[39m(entry[33m.[39mpaths)[33m.[39mnot[33m.[39m[34mtoContain[39m([32m'src/discount.mjs'[39m)[33m;[39m
    [90m159|[39m     [34mexpect[39m(entry[33m.[39maliases)[33m.[39m[34mtoContain[39m([32m'src/discount.mjs'[39m)[33m;[39m
    [90m   |[39m                           [31m^[39m
    [90m160|[39m     [34mexpect[39m(entry[33m.[39mkeywords)[33m.[39mnot[33m.[39m[34mtoContain[39m([32m'src/discount.mjs'[39m)[33m;[39m
    [90m161|[39m     [34mexpect[39m(entry[33m.[39mkeywords)[33m.[39m[34mtoContain[39m([32m'src/promo-engine.mjs'[39m)[33m;[39m

[31m[2m⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯[2/3]⎯[22m[39m

[41m[1m FAIL [22m[49m tests/v060-worktree-postmerge.test.ts[2m > [22mv0.6.0 post-merge worktree review baseline & stale slice pruning[2m > [22m[M2] aggregates multiple merged slices accurately while isolating unrelated main-branch commits and binding spec-index + diff-to-test
[31m[1mAssertionError[22m: expected [ 'src/auth/unrelated.ts', …(2) ] to not include 'src/auth/unrelated.ts'[39m
[36m [2m❯[22m tests/v060-worktree-postmerge.test.ts:[2m168:44[22m[39m
    [90m166|[39m     [34mexpect[39m(diffAudit[33m.[39mchangedProdFiles)[33m.[39m[34mtoContain[39m([32m'src/mod-a/a.ts'[39m)[33m;[39m
    [90m167|[39m     [34mexpect[39m(diffAudit[33m.[39mchangedProdFiles)[33m.[39m[34mtoContain[39m([32m'src/mod-b/b.ts'[39m)[33m;[39m
    [90m168|[39m     expect(diffAudit.changedProdFiles).not.toContain('src/auth/unrelat…
    [90m   |[39m                                            [31m^[39m
    [90m169|[39m     [34mexpect[39m(diffAudit[33m.[39maddedTestCases)[33m.[39m[34mtoBeGreaterThanOrEqual[39m([34m2[39m)[33m;[39m
    [90m170|[39m

[31m[2m⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯[3/3]⎯[22m[39m


[2m Test Files [22m [1m[31m3 failed[39m[22m[2m | [22m[1m[32m110 passed[39m[22m[90m (113)[39m
[2m      Tests [22m [1m[31m3 failed[39m[22m[2m | [22m[1m[32m566 passed[39m[22m[2m | [22m[33m5 skipped[39m[90m (574)[39m
[2m   Start at [22m 14:07:57
[2m   Duration [22m 148.78s[2m (tests 98%, import 1%)[22m
```
- **Lint** (`npm run typecheck`): **PASS** (exit 0, 5062ms)
```text
> specrule@0.13.1 typecheck
> tsc --noEmit
```
- **Build** (`npm run build`): **PASS** (exit 0, 6339ms)
```text
> specrule@0.13.1 build
> tsc -p tsconfig.json
```

<!-- Machine-parsed section: keep headings and PASS/FAIL labels in English -->
### Verification Run — 2026-12-30T06:15:58.960Z
- Spec Validation: PASS (0 issue(s))
- Workspace Fingerprint: `196dbb9477152bee`
- **Test** (`npm test`): **PASS** (exit 0, 157142ms)
```text
 [32m✓[39m tests/v090-finish-fingerprint-reuse.test.ts [2m([22m[2m4 tests[22m[2m)[22m[33m 15651[2mms[22m[39m
   [32m✓[39m v0.9.0 safe fresh-verification fingerprint reuse in `specrule finish` [2m(4)[22m
     [33m[2m✓[22m[39m [S1] reuses fresh passing verification in `finish` (1 test run total) while standalone `verify` always re-executes[33m 9064[2mms[22m[39m
     [33m[2m✓[22m[39m [S2] refuses reuse and re-runs tests whenever code, spec artifacts, evidence.md, commands, package.json#scripts, or --test override changes[33m 2569[2mms[22m[39m
     [33m[2m✓[22m[39m [S3] emits delta-only MODIFIED spec template when living spec exists and ADDED when absent (en & zh-CN)[33m 708[2mms[22m[39m
     [33m[2m✓[22m[39m [S4] invalidates reuse & blocks live when living-spec guardrails change, surfaces proactive [Active Guardrails] radar, and emits Rust #[test] probe hint[33m 3306[2mms[22m[39m
 [32m✓[39m tests/verify-and-diff.test.ts [2m([22m[2m6 tests[22m[2m)[22m[33m 20207[2mms[22m[39m
   [32m✓[39m diff preview, content-tree fingerprinting & deterministic verifier [2m(6)[22m
     [33m[2m✓[22m[39m executes verification commands, rejects zero-command runs, and enforces streaming hang detection + CPU liveness + maxTimeoutMs[33m 15394[2mms[22m[39m
     [33m[2m✓[22m[39m content-tree fingerprint survives git add, git commit, and tasks.md checkoff, yet catches Chinese filename, spec, config, and non-Git edits[33m 4480[2mms[22m[39m

[2m Test Files [22m [1m[32m113 passed[39m[22m[90m (113)[39m
[2m      Tests [22m [1m[32m569 passed[39m[22m[2m | [22m[33m5 skipped[39m[90m (574)[39m
[2m   Start at [22m 14:13:20
[2m   Duration [22m 147.53s[2m (tests 97%, import 2%, transform 1%)[22m
```
- **Lint** (`npm run typecheck`): **PASS** (exit 0, 5124ms)
```text
> specrule@0.13.1 typecheck
> tsc --noEmit
```
- **Build** (`npm run build`): **PASS** (exit 0, 5684ms)
```text
> specrule@0.13.1 build
> tsc -p tsconfig.json
```

### Adversarial Probe Receipt — 2026-12-30T06:18:11.165Z
- Code Fingerprint: `196dbb9477152bee` (unchanged before/after probe)
- Probe Hash: `6125410b61f774b0` | Cases: 4 | Assertions: 11 | Result: **FAIL** (exit 1, 8365ms)
- Files: specrule/changes/v0140-rt-index-audit-and-hygiene/.probes/__sr_probe_adversarial.test.ts
```text
[36m [2m❯[22m specrule/changes/v0140-rt-index-audit-and-hygiene/.probes/__sr_probe_adversarial.test.ts:[2m38:93[22m[39m
    [90m 36|[39m       fs[33m.[39m[34mwriteFileSync[39m(idxPath[33m,[39m [33mJSON[39m[33m.[39m[34mstringify[39m(mutated[33m,[39m [35mnull[39m[33m,[39m [34m2[39m))[33m;[39m
    [90m 37|[39m       [35mconst[39m drifted [33m=[39m [34minspectSpecIndexHealth[39m(tmp[33m,[39m cfg)[33m;[39m
    [90m 38|[39m       expect(drifted.drifted && drifted.reasons.some((r) => r.includes…
    [90m   |[39m                                                                                             [31m^[39m
    [90m 39|[39m       [34mrepairSpecIndexSafely[39m(tmp[33m,[39m cfg)[33m;[39m
    [90m 40|[39m       [35mconst[39m healed [33m=[39m [34minspectSpecIndexHealth[39m(tmp[33m,[39m cfg)[33m;[39m

[31m[2m⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯[1/1]⎯[22m[39m


[2m Test Files [22m [1m[31m1 failed[39m[22m[90m (1)[39m
[2m      Tests [22m [1m[31m1 failed[39m[22m[2m | [22m[1m[32m3 passed[39m[22m[90m (4)[39m
[2m   Start at [22m 14:18:03
[2m   Duration [22m 7.52s[2m (tests 60%, import 26%, transform 14%)[22m
```

### Adversarial Probe Receipt — 2026-12-30T06:18:30.484Z
- Code Fingerprint: `196dbb9477152bee` (unchanged before/after probe)
- Probe Hash: `9b32c4f2e665ba4e` | Cases: 4 | Assertions: 11 | Result: **PASS** (exit 0, 5663ms)
- Files: specrule/changes/v0140-rt-index-audit-and-hygiene/.probes/__sr_probe_adversarial.test.ts
```text
[1m[30m[46m RUN [49m[39m[22m [36mv5.1.2 [39m[90mF:/ZcodeProject/SpecRule[39m

 [32m✓[39m specrule/changes/v0140-rt-index-audit-and-hygiene/.probes/__sr_probe_adversarial.test.ts [2m([22m[2m4 tests[22m[2m)[22m[33m 4200[2mms[22m[39m
   [32m✓[39m v0140 blind adversarial probes [2m(4)[22m
     [33m[2m✓[22m[39m [S2] excludes interleaved main commits and reports 0 negative assertions on prod-only git diffs[33m 3214[2mms[22m[39m
     [33m[2m✓[22m[39m [S5] exempts .css line count only while keeping .html counted and security-scanned[33m 887[2mms[22m[39m

[2m Test Files [22m [1m[32m1 passed[39m[22m[90m (1)[39m
[2m      Tests [22m [1m[32m4 passed[39m[22m[90m (4)[39m
[2m   Start at [22m 14:18:25
[2m   Duration [22m 4.73s[2m (tests 91%, transform 4%, import 4%)[22m
```

<!-- SPECRULE:REVIEW:START -->
### Two-Stage Review Record — 2026-12-30T06:18:56.495Z
- Workspace Fingerprint: `196dbb9477152bee`
- Artifacts Fingerprint: `0f76745e1fcc6d24`
- Review Tier: `strict` (computed: `strict`, reviewer: `subagent`)
- Stage 1 Spec Compliance: PASS
- Stage 2 Code Quality: PASS
- Notes: Helium blind probe PASS (4 cases, 11 assertions, exit 0, Probe Hash 9b32c4f2e665ba4e); STAGE1+STAGE2 PASS
<!-- SPECRULE:REVIEW:END -->
