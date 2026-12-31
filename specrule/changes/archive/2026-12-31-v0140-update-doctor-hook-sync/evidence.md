# Verification Evidence: v0140-update-doctor-hook-sync

<!-- Machine-parsed section: keep headings and PASS/FAIL labels in English -->
### Verification Run — 2026-12-31T01:51:50.596Z
- Spec Validation: PASS (0 issue(s))
- Workspace Fingerprint: `ccd1261db852ae71`
- **Test** (`npm test`): **FAIL** (exit 1, 208522ms)
```text
     [33m[2m✓[22m[39m [S5] echoes --allow-no-red waiver in STRICT PROBE_EVIDENCE_REQUIRED Next command hint without prematurely persisting waiver[33m 13265[2mms[22m[39m
     [33m[2m✓[22m[39m [S1] [S2] [S3] [S4] [S5] locks all 17 blind-probe regressions (decoy .git, out-of-boundary root, symlinked vitest RCE, Go ./... wildcard, describe default-arg / Python globals / Go init / TS return-type helper, Chinese duplicate/traceability, and shell-safe waiver echo)[33m 5705[2mms[22m[39m
 [32m✓[39m tests/verify-and-diff.test.ts [2m([22m[2m6 tests[22m[2m)[22m[33m 24865[2mms[22m[39m
   [32m✓[39m diff preview, content-tree fingerprinting & deterministic verifier [2m(6)[22m
     [33m[2m✓[22m[39m executes verification commands, rejects zero-command runs, and enforces streaming hang detection + CPU liveness + maxTimeoutMs[33m 18313[2mms[22m[39m
     [33m[2m✓[22m[39m content-tree fingerprint survives git add, git commit, and tasks.md checkoff, yet catches Chinese filename, spec, config, and non-Git edits[33m 6059[2mms[22m[39m

[31m⎯⎯⎯⎯⎯⎯⎯[39m[1m[41m Failed Tests 1 [49m[22m[31m⎯⎯⎯⎯⎯⎯⎯[39m

[41m[1m FAIL [22m[49m tests/v0103-architecture-guards.test.ts[2m > [22mv0.10.3 zero-cycle architecture guards, hook parity & release resilience[2m > [22m[S2] locks dist/ ESM runtime export snapshots and .d.ts declarations across all 12 modular facades
[31m[1mAssertionError[22m: Export snapshot drift in dist/adapters/installer.js: expected [ 'installToolAdapters', …(6) ] to deeply equal [ 'installToolAdapters', …(5) ][39m

[32m- Expected[39m
[31m+ Received[39m

[2m  [[22m
[2m    "installToolAdapters",[22m
[2m    "isGitTrackedFile",[22m
[2m    "renderManagedInstructionBody",[22m
[31m+   "renderRuleFileContent",[39m
[2m    "resolveGitInfoExcludePath",[22m
[2m    "resolveGitRepoPrefix",[22m
[2m    "uninstallToolAdapters",[22m
[2m  ][22m

[36m [2m❯[22m tests/v0103-architecture-guards.test.ts:[2m254:75[22m[39m
    [90m252|[39m       expect(fs.existsSync(absDts), `${relJs.replace(/\.js$/, '.d.ts')…
    [90m253|[39m       [35mconst[39m ns [33m=[39m [35mawait[39m [35mimport[39m([34mpathToFileURL[39m(absJs)[33m.[39mhref)[33m;[39m
    [90m254|[39m       expect(Object.keys(ns).sort(), `Export snapshot drift in ${relJs…
    [90m   |[39m                                                                           [31m^[39m
    [90m255|[39m     }
    [90m256|[39m   })[33m;[39m

[31m[2m⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯[1/1]⎯[22m[39m


[2m Test Files [22m [1m[31m1 failed[39m[22m[2m | [22m[1m[32m121 passed[39m[22m[90m (122)[39m
[2m      Tests [22m [1m[31m1 failed[39m[22m[2m | [22m[1m[32m600 passed[39m[22m[2m | [22m[33m5 skipped[39m[90m (606)[39m
[2m   Start at [22m 09:48:20
[2m   Duration [22m 197.45s[2m (tests 98%, import 1%, transform 1%)[22m
```
- **Lint** (`npm run typecheck`): **PASS** (exit 0, 6223ms)
```text
> specrule@0.13.1 typecheck
> tsc --noEmit
```
- **Build** (`npm run build`): **PASS** (exit 0, 5920ms)
```text
> specrule@0.13.1 build
> tsc -p tsconfig.json
```

<!-- Machine-parsed section: keep headings and PASS/FAIL labels in English -->
### Verification Run — 2026-12-31T01:55:55.616Z
- Spec Validation: PASS (0 issue(s))
- Workspace Fingerprint: `529ab93c0026e940`
- **Test** (`npm test`): **PASS** (exit 0, 178633ms)
```text
     [33m[2m✓[22m[39m [S2] allows trusted-base targeted RED specialization (cargo/vitest/pytest/go) with shell:false while blocking untrusted repos and injection/config flags[33m 5490[2mms[22m[39m
     [33m[2m✓[22m[39m [S3] tolerates benign additive top-level helpers (TS/Rust) and new describe blocks after RED while strictly blocking shadowing, hooks, and wrappers[33m 9109[2mms[22m[39m
     [33m[2m✓[22m[39m [S4] recognizes Chinese quick micro-spec scenario headings (`#### 场景 [S1]:`) without false MISSING_SCENARIO warnings[33m 3375[2mms[22m[39m
     [33m[2m✓[22m[39m [S5] echoes --allow-no-red waiver in STRICT PROBE_EVIDENCE_REQUIRED Next command hint without prematurely persisting waiver[33m 11177[2mms[22m[39m
     [33m[2m✓[22m[39m [S1] [S2] [S3] [S4] [S5] locks all 17 blind-probe regressions (decoy .git, out-of-boundary root, symlinked vitest RCE, Go ./... wildcard, describe default-arg / Python globals / Go init / TS return-type helper, Chinese duplicate/traceability, and shell-safe waiver echo)[33m 9133[2mms[22m[39m
 [32m✓[39m tests/verify-and-diff.test.ts [2m([22m[2m6 tests[22m[2m)[22m[33m 24413[2mms[22m[39m
   [32m✓[39m diff preview, content-tree fingerprinting & deterministic verifier [2m(6)[22m
     [33m[2m✓[22m[39m previews Delta Spec merge diffs against existing living specs without mutating files[33m 358[2mms[22m[39m
     [33m[2m✓[22m[39m executes verification commands, rejects zero-command runs, and enforces streaming hang detection + CPU liveness + maxTimeoutMs[33m 16675[2mms[22m[39m
     [33m[2m✓[22m[39m content-tree fingerprint survives git add, git commit, and tasks.md checkoff, yet catches Chinese filename, spec, config, and non-Git edits[33m 7293[2mms[22m[39m

[2m Test Files [22m [1m[32m122 passed[39m[22m[90m (122)[39m
[2m      Tests [22m [1m[32m601 passed[39m[22m[2m | [22m[33m5 skipped[39m[90m (606)[39m
[2m   Start at [22m 09:52:51
[2m   Duration [22m 170.63s[2m (tests 97%, import 2%, transform 1%)[22m
```
- **Lint** (`npm run typecheck`): **PASS** (exit 0, 4643ms)
```text
> specrule@0.13.1 typecheck
> tsc --noEmit
```
- **Build** (`npm run build`): **PASS** (exit 0, 8341ms)
```text
> specrule@0.13.1 build
> tsc -p tsconfig.json
```

<!-- SPECRULE:REVIEW:START -->
### Two-Stage Review Record — 2026-12-31T01:56:02.312Z
- Workspace Fingerprint: `529ab93c0026e940`
- Artifacts Fingerprint: `08d8f1a677063f44`
- Review Tier: `standard` (computed: `standard`, reviewer: `host`)
- Stage 1 Spec Compliance: PASS
- Stage 2 Code Quality: PASS
- Notes: SECOND_PASS: skipped (0 findings); verified 7 prod file(s), 3 scenario(s) mapped, 3 test(s) added.
<!-- SPECRULE:REVIEW:END -->
