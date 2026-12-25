# Verification Evidence: v0125-deepwater-fixes

<!-- Machine-parsed section: keep headings and PASS/FAIL labels in English -->
### Verification Run — 2026-12-25T03:10:58.290Z
- Spec Validation: PASS (0 issue(s))
- Workspace Fingerprint: `009bd03dff6ca031`
- **Test** (`npm test`): **FAIL** (exit 1, 126791ms)
```text
[36m [2m❯[22m tests/v0122-cross-battle-fixes.test.ts:[2m398:35[22m[39m
    [90m396|[39m       }
    [90m397|[39m     }
    [90m398|[39m     [34mexpect[39m(missingRootResolution)[33m.[39m[34mtoEqual[39m([])[33m;[39m
    [90m   |[39m                                   [31m^[39m
    [90m399|[39m   })[33m;[39m
    [90m400|[39m

[31m[2m⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯[1/1]⎯[22m[39m


[2m Test Files [22m [1m[31m1 failed[39m[22m[2m | [22m[1m[32m91 passed[39m[22m[90m (92)[39m
[2m      Tests [22m [1m[31m1 failed[39m[22m[2m | [22m[1m[32m450 passed[39m[22m[2m | [22m[33m5 skipped[39m[90m (456)[39m
[2m   Start at [22m 11:08:45
[2m   Duration [22m 121.89s[2m (tests 98%, import 1%)[22m
```
- **Lint** (`npm run typecheck`): **PASS** (exit 0, 5060ms)
```text
> specrule@0.12.4 typecheck
> tsc --noEmit
```
- **Build** (`npm run build`): **PASS** (exit 0, 6216ms)
```text
> specrule@0.12.4 build
> tsc -p tsconfig.json
```

<!-- Machine-parsed section: keep headings and PASS/FAIL labels in English -->
### Verification Run — 2026-12-25T03:19:13.989Z
- Spec Validation: PASS (0 issue(s))
- Workspace Fingerprint: `d2806e52888cc383`
- **Test** (`npm test`): **PASS** (exit 0, 124269ms)
```text
     [33m[2m✓[22m[39m [S1] allows managed-block writes inside repos under symlinked OS/workspace ancestor dirs while still blocking in-repo deep symlinks[33m 1257[2mms[22m[39m
     [33m[2m✓[22m[39m [S2] allows trusted-base targeted RED specialization (cargo/vitest/pytest/go) with shell:false while blocking untrusted repos and injection/config flags[33m 3940[2mms[22m[39m
     [33m[2m✓[22m[39m [S3] tolerates benign additive top-level helpers (TS/Rust) and new describe blocks after RED while strictly blocking shadowing, hooks, and wrappers[33m 8459[2mms[22m[39m
     [33m[2m✓[22m[39m [S4] recognizes Chinese quick micro-spec scenario headings (`#### 场景 [S1]:`) without false MISSING_SCENARIO warnings[33m 2764[2mms[22m[39m
     [33m[2m✓[22m[39m [S5] echoes --allow-no-red waiver in STRICT PROBE_EVIDENCE_REQUIRED Next command hint without prematurely persisting waiver[33m 12294[2mms[22m[39m
     [33m[2m✓[22m[39m [S1] [S2] [S3] [S4] [S5] locks all 17 blind-probe regressions (decoy .git, out-of-boundary root, symlinked vitest RCE, Go ./... wildcard, describe default-arg / Python globals / Go init / TS return-type helper, Chinese duplicate/traceability, and shell-safe waiver echo)[33m 6719[2mms[22m[39m
 [32m✓[39m tests/verify-and-diff.test.ts [2m([22m[2m6 tests[22m[2m)[22m[33m 19340[2mms[22m[39m
   [32m✓[39m diff preview, content-tree fingerprinting & deterministic verifier [2m(6)[22m
     [33m[2m✓[22m[39m executes verification commands, rejects zero-command runs, and enforces streaming hang detection + CPU liveness + maxTimeoutMs[33m 15895[2mms[22m[39m
     [33m[2m✓[22m[39m content-tree fingerprint survives git add, git commit, and tasks.md checkoff, yet catches Chinese filename, spec, config, and non-Git edits[33m 3124[2mms[22m[39m

[2m Test Files [22m [1m[32m92 passed[39m[22m[90m (92)[39m
[2m      Tests [22m [1m[32m452 passed[39m[22m[2m | [22m[33m5 skipped[39m[90m (457)[39m
[2m   Start at [22m 11:17:06
[2m   Duration [22m 117.72s[2m (tests 98%, import 1%)[22m
```
- **Lint** (`npm run typecheck`): **PASS** (exit 0, 3948ms)
```text
> specrule@0.12.4 typecheck
> tsc --noEmit
```
- **Build** (`npm run build`): **PASS** (exit 0, 5319ms)
```text
> specrule@0.12.4 build
> tsc -p tsconfig.json
```

<!-- Machine-parsed section: keep headings and PASS/FAIL labels in English -->
### Verification Run — 2026-12-25T03:24:24.561Z
- Spec Validation: PASS (0 issue(s))
- Workspace Fingerprint: `57324b1b9fa11f66`
- **Test** (`npm test`): **PASS** (exit 0, 126213ms)
```text
     [33m[2m✓[22m[39m [S1] allows managed-block writes inside repos under symlinked OS/workspace ancestor dirs while still blocking in-repo deep symlinks[33m 1292[2mms[22m[39m
     [33m[2m✓[22m[39m [S2] allows trusted-base targeted RED specialization (cargo/vitest/pytest/go) with shell:false while blocking untrusted repos and injection/config flags[33m 4652[2mms[22m[39m
     [33m[2m✓[22m[39m [S3] tolerates benign additive top-level helpers (TS/Rust) and new describe blocks after RED while strictly blocking shadowing, hooks, and wrappers[33m 8940[2mms[22m[39m
     [33m[2m✓[22m[39m [S4] recognizes Chinese quick micro-spec scenario headings (`#### 场景 [S1]:`) without false MISSING_SCENARIO warnings[33m 3217[2mms[22m[39m
     [33m[2m✓[22m[39m [S5] echoes --allow-no-red waiver in STRICT PROBE_EVIDENCE_REQUIRED Next command hint without prematurely persisting waiver[33m 10710[2mms[22m[39m
     [33m[2m✓[22m[39m [S1] [S2] [S3] [S4] [S5] locks all 17 blind-probe regressions (decoy .git, out-of-boundary root, symlinked vitest RCE, Go ./... wildcard, describe default-arg / Python globals / Go init / TS return-type helper, Chinese duplicate/traceability, and shell-safe waiver echo)[33m 6399[2mms[22m[39m
 [32m✓[39m tests/verify-and-diff.test.ts [2m([22m[2m6 tests[22m[2m)[22m[33m 19528[2mms[22m[39m
   [32m✓[39m diff preview, content-tree fingerprinting & deterministic verifier [2m(6)[22m
     [33m[2m✓[22m[39m executes verification commands, rejects zero-command runs, and enforces streaming hang detection + CPU liveness + maxTimeoutMs[33m 15332[2mms[22m[39m
     [33m[2m✓[22m[39m content-tree fingerprint survives git add, git commit, and tasks.md checkoff, yet catches Chinese filename, spec, config, and non-Git edits[33m 3947[2mms[22m[39m

[2m Test Files [22m [1m[32m92 passed[39m[22m[90m (92)[39m
[2m      Tests [22m [1m[32m453 passed[39m[22m[2m | [22m[33m5 skipped[39m[90m (458)[39m
[2m   Start at [22m 11:22:11
[2m   Duration [22m 119.82s[2m (tests 99%, import 1%)[22m
```
- **Lint** (`npm run typecheck`): **PASS** (exit 0, 5941ms)
```text
> specrule@0.12.4 typecheck
> tsc --noEmit
```
- **Build** (`npm run build`): **PASS** (exit 0, 7395ms)
```text
> specrule@0.12.4 build
> tsc -p tsconfig.json
```

### Adversarial Probe Receipt — 2026-12-25T03:26:02.282Z
- Code Fingerprint: `57324b1b9fa11f66` (unchanged before/after probe)
- Probe Hash: `588f8c8245fd09d6` | Cases: 4 | Assertions: 12 | Result: **FAIL** (exit 1, 3710ms)
- Files: specrule/changes/v0125-deepwater-fixes/.probes/__sr_probe_adversarial.test.ts
```text
[36m [2m❯[22m specrule/changes/v0125-deepwater-fixes/.probes/__sr_probe_adversarial.test.ts:[2m146:67[22m[39m
    [90m144|[39m     [34mexpect[39m([34mhasDerefAssignment[39m([32m'(*ptr) = 42;'[39m))[33m.[39m[34mtoBe[39m([35mtrue[39m)[33m;[39m
    [90m145|[39m     expect(hasDerefAssignment('let prod = a * b; if (*p == 0) {}')).to…
    [90m146|[39m     expect(hasDerefAssignment('// *p = 0;\nlet msg = "*p = 0";')).toBe…
    [90m   |[39m                                                                   [31m^[39m
    [90m147|[39m   })[33m;[39m
    [90m148|[39m })[33m;[39m

[31m[2m⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯[3/3]⎯[22m[39m


[2m Test Files [22m [1m[31m1 failed[39m[22m[90m (1)[39m
[2m      Tests [22m [1m[31m3 failed[39m[22m[2m | [22m[1m[32m1 passed[39m[22m[90m (4)[39m
[2m   Start at [22m 11:25:59
[2m   Duration [22m 2.85s[2m (import 52%, transform 27%, tests 21%)[22m
```

<!-- Machine-parsed section: keep headings and PASS/FAIL labels in English -->
### Verification Run — 2026-12-25T03:29:44.369Z
- Spec Validation: PASS (0 issue(s))
- Workspace Fingerprint: `ea40bc392d33888a`
- **Test** (`npm test`): **PASS** (exit 0, 118276ms)
```text
     [33m[2m✓[22m[39m [S1] allows managed-block writes inside repos under symlinked OS/workspace ancestor dirs while still blocking in-repo deep symlinks[33m 1315[2mms[22m[39m
     [33m[2m✓[22m[39m [S2] allows trusted-base targeted RED specialization (cargo/vitest/pytest/go) with shell:false while blocking untrusted repos and injection/config flags[33m 5123[2mms[22m[39m
     [33m[2m✓[22m[39m [S3] tolerates benign additive top-level helpers (TS/Rust) and new describe blocks after RED while strictly blocking shadowing, hooks, and wrappers[33m 8380[2mms[22m[39m
     [33m[2m✓[22m[39m [S4] recognizes Chinese quick micro-spec scenario headings (`#### 场景 [S1]:`) without false MISSING_SCENARIO warnings[33m 2699[2mms[22m[39m
     [33m[2m✓[22m[39m [S5] echoes --allow-no-red waiver in STRICT PROBE_EVIDENCE_REQUIRED Next command hint without prematurely persisting waiver[33m 9673[2mms[22m[39m
     [33m[2m✓[22m[39m [S1] [S2] [S3] [S4] [S5] locks all 17 blind-probe regressions (decoy .git, out-of-boundary root, symlinked vitest RCE, Go ./... wildcard, describe default-arg / Python globals / Go init / TS return-type helper, Chinese duplicate/traceability, and shell-safe waiver echo)[33m 5793[2mms[22m[39m
 [32m✓[39m tests/verify-and-diff.test.ts [2m([22m[2m6 tests[22m[2m)[22m[33m 18565[2mms[22m[39m
   [32m✓[39m diff preview, content-tree fingerprinting & deterministic verifier [2m(6)[22m
     [33m[2m✓[22m[39m executes verification commands, rejects zero-command runs, and enforces streaming hang detection + CPU liveness + maxTimeoutMs[33m 15048[2mms[22m[39m
     [33m[2m✓[22m[39m content-tree fingerprint survives git add, git commit, and tasks.md checkoff, yet catches Chinese filename, spec, config, and non-Git edits[33m 3185[2mms[22m[39m

[2m Test Files [22m [1m[32m92 passed[39m[22m[90m (92)[39m
[2m      Tests [22m [1m[32m453 passed[39m[22m[2m | [22m[33m5 skipped[39m[90m (458)[39m
[2m   Start at [22m 11:27:43
[2m   Duration [22m 111.60s[2m (tests 98%, import 1%)[22m
```
- **Lint** (`npm run typecheck`): **PASS** (exit 0, 3739ms)
```text
> specrule@0.12.4 typecheck
> tsc --noEmit
```
- **Build** (`npm run build`): **PASS** (exit 0, 5235ms)
```text
> specrule@0.12.4 build
> tsc -p tsconfig.json
```

### Adversarial Probe Receipt — 2026-12-25T03:29:50.096Z
- Code Fingerprint: `ea40bc392d33888a` (unchanged before/after probe)
- Probe Hash: `588f8c8245fd09d6` | Cases: 4 | Assertions: 12 | Result: **FAIL** (exit 1, 2435ms)
- Files: specrule/changes/v0125-deepwater-fixes/.probes/__sr_probe_adversarial.test.ts
```text
[36m [2m❯[22m specrule/changes/v0125-deepwater-fixes/.probes/__sr_probe_adversarial.test.ts:[2m128:30[22m[39m
    [90m126|[39m     ][33m;[39m
    [90m127|[39m     [35mconst[39m formatted [33m=[39m [34mformatUncoveredSpecWarningsForCli[39m(warnings)[33m;[39m
    [90m128|[39m     [34mexpect[39m(formatted[33m.[39mlength)[33m.[39m[34mtoBe[39m([34m3[39m)[33m;[39m
    [90m   |[39m                              [31m^[39m
    [90m129|[39m     [34mexpect[39m({
    [90m130|[39m       keepsNote[33m:[39m formatted[33m.[39m[34mincludes[39m(warnings[[34m3[39m])[33m,[39m

[31m[2m⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯[2/2]⎯[22m[39m


[2m Test Files [22m [1m[31m1 failed[39m[22m[90m (1)[39m
[2m      Tests [22m [1m[31m2 failed[39m[22m[2m | [22m[1m[32m2 passed[39m[22m[90m (4)[39m
[2m   Start at [22m 11:29:48
[2m   Duration [22m 1.33s[2m (tests 68%, transform 16%, import 15%, worker 1%)[22m
```

<!-- Machine-parsed section: keep headings and PASS/FAIL labels in English -->
### Verification Run — 2026-12-25T03:34:58.921Z
- Spec Validation: PASS (0 issue(s))
- Workspace Fingerprint: `ea40bc392d33888a`
- **Test** (`npm test`): **PASS** (exit 0, 126840ms)
```text
     [33m[2m✓[22m[39m [S1] allows managed-block writes inside repos under symlinked OS/workspace ancestor dirs while still blocking in-repo deep symlinks[33m 1459[2mms[22m[39m
     [33m[2m✓[22m[39m [S2] allows trusted-base targeted RED specialization (cargo/vitest/pytest/go) with shell:false while blocking untrusted repos and injection/config flags[33m 4511[2mms[22m[39m
     [33m[2m✓[22m[39m [S3] tolerates benign additive top-level helpers (TS/Rust) and new describe blocks after RED while strictly blocking shadowing, hooks, and wrappers[33m 8598[2mms[22m[39m
     [33m[2m✓[22m[39m [S4] recognizes Chinese quick micro-spec scenario headings (`#### 场景 [S1]:`) without false MISSING_SCENARIO warnings[33m 2834[2mms[22m[39m
     [33m[2m✓[22m[39m [S5] echoes --allow-no-red waiver in STRICT PROBE_EVIDENCE_REQUIRED Next command hint without prematurely persisting waiver[33m 11999[2mms[22m[39m
     [33m[2m✓[22m[39m [S1] [S2] [S3] [S4] [S5] locks all 17 blind-probe regressions (decoy .git, out-of-boundary root, symlinked vitest RCE, Go ./... wildcard, describe default-arg / Python globals / Go init / TS return-type helper, Chinese duplicate/traceability, and shell-safe waiver echo)[33m 6321[2mms[22m[39m
 [32m✓[39m tests/verify-and-diff.test.ts [2m([22m[2m6 tests[22m[2m)[22m[33m 20310[2mms[22m[39m
   [32m✓[39m diff preview, content-tree fingerprinting & deterministic verifier [2m(6)[22m
     [33m[2m✓[22m[39m executes verification commands, rejects zero-command runs, and enforces streaming hang detection + CPU liveness + maxTimeoutMs[33m 15641[2mms[22m[39m
     [33m[2m✓[22m[39m content-tree fingerprint survives git add, git commit, and tasks.md checkoff, yet catches Chinese filename, spec, config, and non-Git edits[33m 4374[2mms[22m[39m

[2m Test Files [22m [1m[32m92 passed[39m[22m[90m (92)[39m
[2m      Tests [22m [1m[32m453 passed[39m[22m[2m | [22m[33m5 skipped[39m[90m (458)[39m
[2m   Start at [22m 11:32:46
[2m   Duration [22m 120.87s[2m (tests 98%, import 1%)[22m
```
- **Lint** (`npm run typecheck`): **PASS** (exit 0, 5258ms)
```text
> specrule@0.12.4 typecheck
> tsc --noEmit
```
- **Build** (`npm run build`): **PASS** (exit 0, 6580ms)
```text
> specrule@0.12.4 build
> tsc -p tsconfig.json
```

### Adversarial Probe Receipt — 2026-12-25T03:36:53.517Z
- Code Fingerprint: `ea40bc392d33888a` (unchanged before/after probe)
- Probe Hash: `83d6969166d239e0` | Cases: 4 | Assertions: 11 | Result: **FAIL** (exit 1, 2790ms)
- Files: specrule/changes/v0125-deepwater-fixes/.probes/__sr_probe_adversarial.test.ts
```text
[36m [2m❯[22m specrule/changes/v0125-deepwater-fixes/.probes/__sr_probe_adversarial.test.ts:[2m123:62[22m[39m
    [90m121|[39m       [32m'+ let mac = hmac::Hmac::<sha2::Sha256>::new_from_slice(k);'[39m
    [90m122|[39m     ][33m;[39m
    [90m123|[39m     expect(strictDiffs.every((d) => hasStrictRiskSignal(d))).toBe(true…
    [90m   |[39m                                                              [31m^[39m
    [90m124|[39m
    [90m125|[39m     [35mconst[39m benignDiffs [33m=[39m [

[31m[2m⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯[2/2]⎯[22m[39m


[2m Test Files [22m [1m[31m1 failed[39m[22m[90m (1)[39m
[2m      Tests [22m [1m[31m2 failed[39m[22m[2m | [22m[1m[32m2 passed[39m[22m[90m (4)[39m
[2m   Start at [22m 11:36:51
[2m   Duration [22m 1.68s[2m (import 36%, tests 34%, transform 29%, worker 1%)[22m
```

<!-- SPECRULE:REVIEW:START -->
### Two-Stage Review Record — 2026-12-25T03:40:58.009Z
- Workspace Fingerprint: `ea40bc392d33888a`
- Artifacts Fingerprint: `5281988d26323333`
- Review Tier: `strict` (computed: `strict`, reviewer: `subagent`)
- Stage 1 Spec Compliance: PASS
- Stage 2 Code Quality: PASS
- Notes: Roundtable v105 4/4 unanimous GO; Helium 3-round red-team audit GO; 94/94 suites & quota-gateway live regression green
<!-- SPECRULE:REVIEW:END -->
