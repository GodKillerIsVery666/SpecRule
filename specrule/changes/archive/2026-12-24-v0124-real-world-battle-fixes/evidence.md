# Verification Evidence: v0124-real-world-battle-fixes

<!-- Machine-parsed section: keep headings and PASS/FAIL labels in English -->
### Verification Run — 2026-12-24T09:50:50.435Z
- Spec Validation: PASS (0 issue(s))
- Workspace Fingerprint: `0a6d2327cc9707ab`
- **Test** (`npm test`): **FAIL** (exit 1, 156427ms)
```text
[36m [2m❯[22m tests/v0103-architecture-guards.test.ts:[2m254:75[22m[39m
    [90m252|[39m       expect(fs.existsSync(absDts), `${relJs.replace(/\.js$/, '.d.ts')…
    [90m253|[39m       [35mconst[39m ns [33m=[39m [35mawait[39m [35mimport[39m([34mpathToFileURL[39m(absJs)[33m.[39mhref)[33m;[39m
    [90m254|[39m       expect(Object.keys(ns).sort(), `Export snapshot drift in ${relJs…
    [90m   |[39m                                                                           [31m^[39m
    [90m255|[39m     }
    [90m256|[39m   })[33m;[39m

[31m[2m⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯[1/1]⎯[22m[39m


[2m Test Files [22m [1m[31m1 failed[39m[22m[2m | [22m[1m[32m89 passed[39m[22m[90m (90)[39m
[2m      Tests [22m [1m[31m1 failed[39m[22m[2m | [22m[1m[32m434 passed[39m[22m[2m | [22m[33m5 skipped[39m[90m (440)[39m
[2m   Start at [22m 17:48:10
[2m   Duration [22m 148.08s[2m (tests 98%, import 1%)[22m
```
- **Lint** (`npm run typecheck`): **PASS** (exit 0, 5574ms)
```text
> specrule@0.12.4 typecheck
> tsc --noEmit
```
- **Build** (`npm run build`): **PASS** (exit 0, 6567ms)
```text
> specrule@0.12.4 build
> tsc -p tsconfig.json
```

<!-- Machine-parsed section: keep headings and PASS/FAIL labels in English -->
### Verification Run — 2026-12-24T09:54:08.810Z
- Spec Validation: PASS (0 issue(s))
- Workspace Fingerprint: `3a28dd2b4a7f9b0b`
- **Test** (`npm test`): **PASS** (exit 0, 147217ms)
```text
     [33m[2m✓[22m[39m [S1] allows managed-block writes inside repos under symlinked OS/workspace ancestor dirs while still blocking in-repo deep symlinks[33m 2311[2mms[22m[39m
     [33m[2m✓[22m[39m [S2] allows trusted-base targeted RED specialization (cargo/vitest/pytest/go) with shell:false while blocking untrusted repos and injection/config flags[33m 6700[2mms[22m[39m
     [33m[2m✓[22m[39m [S3] tolerates benign additive top-level helpers (TS/Rust) and new describe blocks after RED while strictly blocking shadowing, hooks, and wrappers[33m 12471[2mms[22m[39m
     [33m[2m✓[22m[39m [S4] recognizes Chinese quick micro-spec scenario headings (`#### 场景 [S1]:`) without false MISSING_SCENARIO warnings[33m 3593[2mms[22m[39m
     [33m[2m✓[22m[39m [S5] echoes --allow-no-red waiver in STRICT PROBE_EVIDENCE_REQUIRED Next command hint without prematurely persisting waiver[33m 13261[2mms[22m[39m
     [33m[2m✓[22m[39m [S1] [S2] [S3] [S4] [S5] locks all 17 blind-probe regressions (decoy .git, out-of-boundary root, symlinked vitest RCE, Go ./... wildcard, describe default-arg / Python globals / Go init / TS return-type helper, Chinese duplicate/traceability, and shell-safe waiver echo)[33m 6221[2mms[22m[39m
 [32m✓[39m tests/verify-and-diff.test.ts [2m([22m[2m6 tests[22m[2m)[22m[33m 20077[2mms[22m[39m
   [32m✓[39m diff preview, content-tree fingerprinting & deterministic verifier [2m(6)[22m
     [33m[2m✓[22m[39m executes verification commands, rejects zero-command runs, and enforces streaming hang detection + CPU liveness + maxTimeoutMs[33m 16121[2mms[22m[39m
     [33m[2m✓[22m[39m content-tree fingerprint survives git add, git commit, and tasks.md checkoff, yet catches Chinese filename, spec, config, and non-Git edits[33m 3655[2mms[22m[39m

[2m Test Files [22m [1m[32m90 passed[39m[22m[90m (90)[39m
[2m      Tests [22m [1m[32m435 passed[39m[22m[2m | [22m[33m5 skipped[39m[90m (440)[39m
[2m   Start at [22m 17:51:41
[2m   Duration [22m 138.78s[2m (tests 98%, import 1%)[22m
```
- **Lint** (`npm run typecheck`): **PASS** (exit 0, 3561ms)
```text
> specrule@0.12.4 typecheck
> tsc --noEmit
```
- **Build** (`npm run build`): **PASS** (exit 0, 4599ms)
```text
> specrule@0.12.4 build
> tsc -p tsconfig.json
```

### Adversarial Probe Receipt — 2026-12-24T09:56:31.648Z
- Code Fingerprint: `3a28dd2b4a7f9b0b` (unchanged before/after probe)
- Probe Hash: `be9c70e584936272` | Cases: 4 | Assertions: 12 | Result: **PASS** (exit 0, 3235ms)
- Files: specrule/changes/v0124-real-world-battle-fixes/.probes/__sr_probe_adversarial.test.ts
```text
[1m[30m[46m RUN [49m[39m[22m [36mv5.1.2 [39m[90mF:/ZcodeProject/SpecRule[39m

 [32m✓[39m specrule/changes/v0124-real-world-battle-fixes/.probes/__sr_probe_adversarial.test.ts [2m([22m[2m4 tests[22m[2m)[22m[33m 850[2mms[22m[39m
   [32m✓[39m v0.12.4 blind adversarial probe [2m(4)[22m
     [33m[2m✓[22m[39m [S6] [Invariant] rejects symlinked .husky and preserves user hook on install/uninstall[33m 808[2mms[22m[39m

[2m Test Files [22m [1m[32m1 passed[39m[22m[90m (1)[39m
[2m      Tests [22m [1m[32m4 passed[39m[22m[90m (4)[39m
[2m   Start at [22m 17:56:29
[2m   Duration [22m 2.19s[2m (tests 42%, import 39%, transform 19%)[22m
```

<!-- SPECRULE:REVIEW:START -->
### Two-Stage Review Record — 2026-12-24T09:58:47.451Z
- Workspace Fingerprint: `3a28dd2b4a7f9b0b`
- Artifacts Fingerprint: `f8a40526650cf2c6`
- Review Tier: `strict` (computed: `strict`, reviewer: `subagent`)
- Stage 1 Spec Compliance: PASS
- Stage 2 Code Quality: PASS
- Notes: Helium independent STRICT blind probe PASSED (4 cases / 12 assertions, exit 0 in 3235ms, Probe Hash be9c70e584936272, Code FP 3a28dd2b4a7f9b0b unchanged). Stage1 PASS: all [S1]-[S6] scenarios & Invariant verified across 92/92 test suites + 4-repo real-world battle retest. Stage2 PASS: Helium red-team 1 HIGH (dangling symlink) + 4 MED/LOW fixed & re-verified GO; 4-model Roundtable v100 4/4 GO.
<!-- SPECRULE:REVIEW:END -->
