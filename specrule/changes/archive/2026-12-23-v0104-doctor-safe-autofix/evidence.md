# Verification Evidence: v0104-doctor-safe-autofix

### Adversarial Probe Receipt — 2026-12-23T08:58:32.715Z
- Code Fingerprint: `656c50eafefa23fc` (unchanged before/after probe)
- Probe Hash: `f9a4b5bdec5218ca` | Cases: 4 | Assertions: 11 | Result: **FAIL** (exit 1, 10758ms)
- Files: specrule/changes/v0104-doctor-safe-autofix/.probes/__sr_probe_v0104_doctor_fix.test.ts
```text
[36m [2m❯[22m specrule/changes/v0104-doctor-safe-autofix/.probes/__sr_probe_v0104_doctor_fix.test.ts:[2m142:31[22m[39m
    [90m140|[39m     [34mrunDoctorAutoFix[39m(localNoGit[33m,[39m runDoctorChecks)[33m;[39m
    [90m141|[39m     [35mconst[39m localRun2 [33m=[39m [34mrunDoctorAutoFix[39m(localNoGit[33m,[39m runDoctorChecks)[33m;[39m
    [90m142|[39m     [34mexpect[39m(localRun2[33m.[39mapplied)[33m.[39m[34mtoHaveLength[39m([34m0[39m)[33m;[39m
    [90m   |[39m                               [31m^[39m
    [90m143|[39m   })[33m;[39m
    [90m144|[39m })[33m;[39m

[31m[2m⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯[4/4]⎯[22m[39m


[2m Test Files [22m [1m[31m1 failed[39m[22m[90m (1)[39m
[2m      Tests [22m [1m[31m4 failed[39m[22m[90m (4)[39m
[2m   Start at [22m 16:58:23
[2m   Duration [22m 8.99s[2m (tests 75%, import 15%, transform 9%)[22m
```

### Adversarial Probe Receipt — 2026-12-23T09:01:47.875Z
- Code Fingerprint: `638524bdcbcc0873` (unchanged before/after probe)
- Probe Hash: `f9a4b5bdec5218ca` | Cases: 4 | Assertions: 11 | Result: **PASS** (exit 0, 14149ms)
- Files: specrule/changes/v0104-doctor-safe-autofix/.probes/__sr_probe_v0104_doctor_fix.test.ts
```text
[1m[30m[46m RUN [49m[39m[22m [36mv5.1.2 [39m[90mF:/ZcodeProject/SpecRule[39m

 [32m✓[39m specrule/changes/v0104-doctor-safe-autofix/.probes/__sr_probe_v0104_doctor_fix.test.ts [2m([22m[2m4 tests[22m[2m)[22m[33m 11188[2mms[22m[39m
   [32m✓[39m v0.10.4 doctor --fix adversarial blind probe [2m(4)[22m
     [33m[2m✓[22m[39m [S4][Invariant] fails closed on dangling spec-index symlink, symlinked specrule/ dir escape, and symlinked living spec dir[33m 1336[2mms[22m[39m
     [33m[2m✓[22m[39m [S1][S2] detects and repairs wiped .claude/settings.json hook entries and cleans stale guardMode:off PreToolUse hook[33m 1926[2mms[22m[39m
     [33m[2m✓[22m[39m [S2][Invariant] deduplicates case/dot-slash contractTests without baseline shrink and retains deleted contract baseline[33m 573[2mms[22m[39m
     [33m[2m✓[22m[39m [S2][S3] keeps unknown tool IDs idempotently and avoids non-idempotent rewrite loop under --local without .git[33m 7348[2mms[22m[39m

[2m Test Files [22m [1m[32m1 passed[39m[22m[90m (1)[39m
[2m      Tests [22m [1m[32m4 passed[39m[22m[90m (4)[39m
[2m   Start at [22m 17:01:35
[2m   Duration [22m 12.04s[2m (tests 95%, transform 3%, import 2%)[22m
```

<!-- Machine-parsed section: keep headings and PASS/FAIL labels in English -->
### Verification Run — 2026-12-23T09:06:23.146Z
- Spec Validation: PASS (0 issue(s))
- Workspace Fingerprint: `11ccc269e50f187d`
- **Test** (`npm test`): **PASS** (exit 0, 147579ms)
```text
     [33m[2m✓[22m[39m [M2] excludes subdir specrule & dist from review brief while keeping src/dist and auditing sibling-package strict risk[33m 13227[2mms[22m[39m
     [33m[2m✓[22m[39m [M3] computes Diff-to-Test accurately for merged, uncommitted, renamed, and non-ASCII test files without false DELETED[33m 18173[2mms[22m[39m
     [33m[2m✓[22m[39m [M4] snapshots only dirty subdir tests at RED and fails closed on relative slice path or corrupt primary metadata[33m 6595[2mms[22m[39m
     [33m[2m✓[22m[39m [M5] binds contractTests cleanly on archive, prunes dead worktreeSlices, and preserves legacy prefixed contract compatibility[33m 17182[2mms[22m[39m
     [33m[2m✓[22m[39m [M1] [M2] [M3] [M5] locks blind-probe regression guards (leading wildcard sibling block, untracked sibling risk, post-merge rename, relPrefix/dot-slice polish)[33m 18863[2mms[22m[39m
     [33m[2m✓[22m[39m [R1] [R2] [R3] prevents long-path stat .specrule.yaml leaks, binds trace-mapped contractTests after committed-RED slice merge, and scopes committed RED snapshots[33m 10937[2mms[22m[39m
 [32m✓[39m tests/verify-and-diff.test.ts [2m([22m[2m6 tests[22m[2m)[22m[33m 22459[2mms[22m[39m
   [32m✓[39m diff preview, content-tree fingerprinting & deterministic verifier [2m(6)[22m
     [33m[2m✓[22m[39m executes verification commands, rejects zero-command runs, and enforces streaming hang detection + CPU liveness + maxTimeoutMs[33m 17179[2mms[22m[39m
     [33m[2m✓[22m[39m content-tree fingerprint survives git add, git commit, and tasks.md checkoff, yet catches Chinese filename, spec, config, and non-Git edits[33m 4959[2mms[22m[39m

[2m Test Files [22m [1m[32m68 passed[39m[22m[90m (68)[39m
[2m      Tests [22m [1m[32m338 passed[39m[22m[2m | [22m[33m5 skipped[39m[90m (343)[39m
[2m   Start at [22m 17:03:52
[2m   Duration [22m 138.98s[2m (tests 99%, import 1%)[22m
```
- **Lint** (`npm run typecheck`): **PASS** (exit 0, 5056ms)
```text
> specrule@0.10.4 typecheck
> tsc --noEmit
```
- **Build** (`npm run build`): **PASS** (exit 0, 6236ms)
```text
> specrule@0.10.4 build
> tsc -p tsconfig.json
```

### Adversarial Probe Receipt — 2026-12-23T09:06:38.466Z
- Code Fingerprint: `11ccc269e50f187d` (unchanged before/after probe)
- Probe Hash: `f9a4b5bdec5218ca` | Cases: 4 | Assertions: 11 | Result: **PASS** (exit 0, 11140ms)
- Files: specrule/changes/v0104-doctor-safe-autofix/.probes/__sr_probe_v0104_doctor_fix.test.ts
```text
[1m[30m[46m RUN [49m[39m[22m [36mv5.1.2 [39m[90mF:/ZcodeProject/SpecRule[39m

 [32m✓[39m specrule/changes/v0104-doctor-safe-autofix/.probes/__sr_probe_v0104_doctor_fix.test.ts [2m([22m[2m4 tests[22m[2m)[22m[33m 8844[2mms[22m[39m
   [32m✓[39m v0.10.4 doctor --fix adversarial blind probe [2m(4)[22m
     [33m[2m✓[22m[39m [S4][Invariant] fails closed on dangling spec-index symlink, symlinked specrule/ dir escape, and symlinked living spec dir[33m 926[2mms[22m[39m
     [33m[2m✓[22m[39m [S1][S2] detects and repairs wiped .claude/settings.json hook entries and cleans stale guardMode:off PreToolUse hook[33m 1360[2mms[22m[39m
     [33m[2m✓[22m[39m [S2][Invariant] deduplicates case/dot-slash contractTests without baseline shrink and retains deleted contract baseline[33m 434[2mms[22m[39m
     [33m[2m✓[22m[39m [S2][S3] keeps unknown tool IDs idempotently and avoids non-idempotent rewrite loop under --local without .git[33m 6123[2mms[22m[39m

[2m Test Files [22m [1m[32m1 passed[39m[22m[90m (1)[39m
[2m      Tests [22m [1m[32m4 passed[39m[22m[90m (4)[39m
[2m   Start at [22m 17:06:28
[2m   Duration [22m 9.49s[2m (tests 95%, transform 2%, import 2%)[22m
```

<!-- SPECRULE:REVIEW:START -->
### Two-Stage Review Record — 2026-12-23T09:08:06.121Z
- Workspace Fingerprint: `11ccc269e50f187d`
- Artifacts Fingerprint: `75794a2615ccaee7`
- Review Tier: `strict` (computed: `strict`, reviewer: `subagent`)
- Stage 1 Spec Compliance: PASS
- Stage 2 Code Quality: PASS
- Notes: Roundtable v73 unanimous GO (Opus 5.6 x Fable 5.2 x Neon); blind audit 3 P0 + 8 P1 + 3 P2 all fixed and promoted (probe f9a4b5bdec5218ca flipped 4/4 FAIL -> 4/4 PASS 11/11 assertions); 68/68 suites PASS, 0 cycles, 0 new >=700 soft warnings.
<!-- SPECRULE:REVIEW:END -->
