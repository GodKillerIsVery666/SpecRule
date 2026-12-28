# Verification Evidence: v0131-w7-longrun-perf-precision-polyglot-fixes

<!-- Machine-parsed section: keep headings and PASS/FAIL labels in English -->
### Verification Run — 2026-12-28T09:36:10.171Z
- Spec Validation: PASS (0 issue(s))
- Workspace Fingerprint: `f38eec11f603f20c`
- **Test** (`npm test`): **FAIL** (exit 1, 158049ms)
```text
[31m[1mAssertionError[22m: promise resolved "{ changeId: 'c1', …(6) }" instead of rejecting[39m

[32m- Expected[39m
[31m+ Received[39m

[32m- Error {[39m
[32m-   "message": "rejected promise",[39m
[31m+ {[39m
[31m+   "changeId": "c1",[39m
[31m+   "command": "python -B -c \"<specrule-unittest-loader>\" specrule/changes/c1/.probes/test_sr_probe_p5.py",[39m
...
[31m+   File \"<frozen importlib._bootstrap_external>\", line 759, in exec_module[39m
[31m+   File \"<frozen importlib._bootstrap>\", line 491, in _call_with_frames_removed[39m
[31m+   File \"C:\\Users\\57580\\AppData\\Local\\Temp\\sr-probe-p5-7qycFC\\untrusted-repo\\specrule\\changes\\c1\\.probes\\test_sr_probe_p5.py\", line 1, in <module>[39m
[31m+     import prod_mod[39m
[31m+ ModuleNotFoundError: No module named 'prod_mod'",[39m
[31m+   "passed": false,[39m
[31m+   "receipt": {[39m
[31m+     "assertionCount": 2,[39m
[31m+     "attempts": 1,[39m
[31m+     "caseCount": 2,[39m
[31m+     "codeFingerprint": "ae84a753e5da6441",[39m
[31m+     "command": "python -B -c \"<specrule-unittest-loader>\" specrule/changes/c1/.probes/test_sr_probe_p5.py",[39m
[31m+     "durationMs": 946,[39m
[31m+     "exitCode": 2,[39m
[31m+     "probeFiles": [[39m
[31m+       "specrule/changes/c1/.probes/test_sr_probe_p5.py",[39m
[31m+     ],[39m
[31m+     "probeHash": "605174255630578c",[39m
[31m+     "runnerKind": "native",[39m
[31m+     "specHash": "e3b0c44298fc1c14",[39m
[31m+     "updatedAt": "2026-12-28T09:33:32.303Z",[39m
[31m+   },[39m
[31m+   "receiptPath": "C:\\Users\\57580\\AppData\\Local\\Temp\\sr-probe-p5-7qycFC\\untrusted-repo\\specrule\\changes\\c1\\.probes\\receipt.json",[39m
[2m  }[22m

[36m [2m❯[22m tests/probe-add-v061-probe-mounts-and-subagent-playbook-v061_adversarial.test.ts:[2m76:57[22m[39m
    [90m 74|[39m       fs.writeFileSync(path.join(probesDir, 'test_sr_probe_p5.py'), ma…
    [90m 75|[39m
    [90m 76|[39m       await expect(runChangeProbes(untrustedRepo, 'c1')).rejects.toThr…
    [90m   |[39m                                                         [31m^[39m
    [90m 77|[39m       expect(fs.existsSync(path.join(untrustedRepo, 'pwned.txt'))).toB…
    [90m 78|[39m     } [35mfinally[39m {

[31m[2m⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯[1/1]⎯[22m[39m


[2m Test Files [22m [1m[31m1 failed[39m[22m[2m | [22m[1m[32m104 passed[39m[22m[90m (105)[39m
[2m      Tests [22m [1m[31m1 failed[39m[22m[2m | [22m[1m[32m534 passed[39m[22m[2m | [22m[33m5 skipped[39m[90m (540)[39m
[2m   Start at [22m 17:33:24
[2m   Duration [22m 151.62s[2m (tests 98%, import 1%)[22m
```
- **Lint** (`npm run typecheck`): **PASS** (exit 0, 6405ms)
```text
> specrule@0.13.0 typecheck
> tsc --noEmit
```
- **Build** (`npm run build`): **PASS** (exit 0, 7546ms)
```text
> specrule@0.13.0 build
> tsc -p tsconfig.json
```

<!-- Machine-parsed section: keep headings and PASS/FAIL labels in English -->
### Verification Run — 2026-12-28T09:40:07.033Z
- Spec Validation: PASS (0 issue(s))
- Workspace Fingerprint: `3f515f41ed124b08`
- **Test** (`npm test`): **PASS** (exit 0, 143094ms)
```text
     [33m[2m✓[22m[39m [S1] allows managed-block writes inside repos under symlinked OS/workspace ancestor dirs while still blocking in-repo deep symlinks[33m 2117[2mms[22m[39m
     [33m[2m✓[22m[39m [S2] allows trusted-base targeted RED specialization (cargo/vitest/pytest/go) with shell:false while blocking untrusted repos and injection/config flags[33m 5558[2mms[22m[39m
     [33m[2m✓[22m[39m [S3] tolerates benign additive top-level helpers (TS/Rust) and new describe blocks after RED while strictly blocking shadowing, hooks, and wrappers[33m 9751[2mms[22m[39m
     [33m[2m✓[22m[39m [S4] recognizes Chinese quick micro-spec scenario headings (`#### 场景 [S1]:`) without false MISSING_SCENARIO warnings[33m 3162[2mms[22m[39m
     [33m[2m✓[22m[39m [S5] echoes --allow-no-red waiver in STRICT PROBE_EVIDENCE_REQUIRED Next command hint without prematurely persisting waiver[33m 11016[2mms[22m[39m
     [33m[2m✓[22m[39m [S1] [S2] [S3] [S4] [S5] locks all 17 blind-probe regressions (decoy .git, out-of-boundary root, symlinked vitest RCE, Go ./... wildcard, describe default-arg / Python globals / Go init / TS return-type helper, Chinese duplicate/traceability, and shell-safe waiver echo)[33m 6423[2mms[22m[39m
 [32m✓[39m tests/verify-and-diff.test.ts [2m([22m[2m6 tests[22m[2m)[22m[33m 19817[2mms[22m[39m
   [32m✓[39m diff preview, content-tree fingerprinting & deterministic verifier [2m(6)[22m
     [33m[2m✓[22m[39m executes verification commands, rejects zero-command runs, and enforces streaming hang detection + CPU liveness + maxTimeoutMs[33m 15668[2mms[22m[39m
     [33m[2m✓[22m[39m content-tree fingerprint survives git add, git commit, and tasks.md checkoff, yet catches Chinese filename, spec, config, and non-Git edits[33m 3776[2mms[22m[39m

[2m Test Files [22m [1m[32m105 passed[39m[22m[90m (105)[39m
[2m      Tests [22m [1m[32m535 passed[39m[22m[2m | [22m[33m5 skipped[39m[90m (540)[39m
[2m   Start at [22m 17:37:39
[2m   Duration [22m 135.81s[2m (tests 98%, import 1%)[22m
```
- **Lint** (`npm run typecheck`): **PASS** (exit 0, 5105ms)
```text
> specrule@0.13.0 typecheck
> tsc --noEmit
```
- **Build** (`npm run build`): **PASS** (exit 0, 6171ms)
```text
> specrule@0.13.0 build
> tsc -p tsconfig.json
```

### Adversarial Probe Receipt — 2026-12-28T09:41:55.285Z
- Code Fingerprint: `3f515f41ed124b08` (unchanged before/after probe)
- Probe Hash: `2ed8e7ee65dcb823` | Cases: 4 | Assertions: 11 | Result: **FAIL** (exit 1, 4968ms)
- Files: specrule/changes/v0131-w7-longrun-perf-precision-polyglot-fixes/.probes/__sr_probe_adversarial.test.ts
```text
[36m [2m❯[22m specrule/changes/v0131-w7-longrun-perf-precision-polyglot-fixes/.probes/__sr_probe_adversarial.test.ts:[2m99:139[22m[39m
    [90m 97|[39m     })[33m;[39m
    [90m 98|[39m     const hookOut = execFileSync(process.execPath, [path.join(REPO_ROO…
    [90m 99|[39m     expect(hookOut.includes('[domain-10]') && !hookOut.includes('[doma…
    [90m   |[39m                                                                                                                                           [31m^[39m
    [90m100|[39m
    [90m101|[39m     [35mconst[39m s5Dir [33m=[39m [34mmkTmp[39m([32m'sr-w7-s5-'[39m)[33m;[39m

[31m[2m⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯[1/1]⎯[22m[39m


[2m Test Files [22m [1m[31m1 failed[39m[22m[90m (1)[39m
[2m      Tests [22m [1m[31m1 failed[39m[22m[2m | [22m[1m[32m3 passed[39m[22m[90m (4)[39m
[2m   Start at [22m 17:41:51
[2m   Duration [22m 3.74s[2m (import 46%, transform 29%, tests 24%)[22m
```

### Adversarial Probe Receipt — 2026-12-28T09:42:52.185Z
- Code Fingerprint: `3f515f41ed124b08` (unchanged before/after probe)
- Probe Hash: `98407681c0581af3` | Cases: 4 | Assertions: 11 | Result: **FAIL** (exit 1, 2998ms)
- Files: specrule/changes/v0131-w7-longrun-perf-precision-polyglot-fixes/.probes/__sr_probe_adversarial.test.ts
```text
[36m [2m❯[22m specrule/changes/v0131-w7-longrun-perf-precision-polyglot-fixes/.probes/__sr_probe_adversarial.test.ts:[2m112:116[22m[39m
    [90m110|[39m       })
    [90m111|[39m     })[33m;[39m
    [90m112|[39m     expect(querySpecContext(s5Dir, ['packages/admin-api/src/reporting.…
    [90m   |[39m                                                                                                                    [31m^[39m
    [90m113|[39m     expect(querySpecContext(s5Dir, ['packages/admin-api/src/brand-new.…
    [90m114|[39m

[31m[2m⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯[1/1]⎯[22m[39m


[2m Test Files [22m [1m[31m1 failed[39m[22m[90m (1)[39m
[2m      Tests [22m [1m[31m1 failed[39m[22m[2m | [22m[1m[32m3 passed[39m[22m[90m (4)[39m
[2m   Start at [22m 17:42:50
[2m   Duration [22m 1.53s[2m (tests 60%, transform 20%, import 19%, worker 1%)[22m
```

<!-- Machine-parsed section: keep headings and PASS/FAIL labels in English -->
### Verification Run — 2026-12-28T09:46:12.623Z
- Spec Validation: PASS (0 issue(s))
- Workspace Fingerprint: `7e5dd8c56cc08dc2`
- **Test** (`npm test`): **PASS** (exit 0, 151436ms)
```text
     [33m[2m✓[22m[39m [S1] allows managed-block writes inside repos under symlinked OS/workspace ancestor dirs while still blocking in-repo deep symlinks[33m 2073[2mms[22m[39m
     [33m[2m✓[22m[39m [S2] allows trusted-base targeted RED specialization (cargo/vitest/pytest/go) with shell:false while blocking untrusted repos and injection/config flags[33m 5622[2mms[22m[39m
     [33m[2m✓[22m[39m [S3] tolerates benign additive top-level helpers (TS/Rust) and new describe blocks after RED while strictly blocking shadowing, hooks, and wrappers[33m 11306[2mms[22m[39m
     [33m[2m✓[22m[39m [S4] recognizes Chinese quick micro-spec scenario headings (`#### 场景 [S1]:`) without false MISSING_SCENARIO warnings[33m 4423[2mms[22m[39m
     [33m[2m✓[22m[39m [S5] echoes --allow-no-red waiver in STRICT PROBE_EVIDENCE_REQUIRED Next command hint without prematurely persisting waiver[33m 11145[2mms[22m[39m
     [33m[2m✓[22m[39m [S1] [S2] [S3] [S4] [S5] locks all 17 blind-probe regressions (decoy .git, out-of-boundary root, symlinked vitest RCE, Go ./... wildcard, describe default-arg / Python globals / Go init / TS return-type helper, Chinese duplicate/traceability, and shell-safe waiver echo)[33m 6524[2mms[22m[39m
 [32m✓[39m tests/verify-and-diff.test.ts [2m([22m[2m6 tests[22m[2m)[22m[33m 19733[2mms[22m[39m
   [32m✓[39m diff preview, content-tree fingerprinting & deterministic verifier [2m(6)[22m
     [33m[2m✓[22m[39m executes verification commands, rejects zero-command runs, and enforces streaming hang detection + CPU liveness + maxTimeoutMs[33m 15211[2mms[22m[39m
     [33m[2m✓[22m[39m content-tree fingerprint survives git add, git commit, and tasks.md checkoff, yet catches Chinese filename, spec, config, and non-Git edits[33m 4212[2mms[22m[39m

[2m Test Files [22m [1m[32m105 passed[39m[22m[90m (105)[39m
[2m      Tests [22m [1m[32m536 passed[39m[22m[2m | [22m[33m5 skipped[39m[90m (541)[39m
[2m   Start at [22m 17:43:37
[2m   Duration [22m 144.65s[2m (tests 98%, import 1%)[22m
```
- **Lint** (`npm run typecheck`): **PASS** (exit 0, 4667ms)
```text
> specrule@0.13.0 typecheck
> tsc --noEmit
```
- **Build** (`npm run build`): **PASS** (exit 0, 6023ms)
```text
> specrule@0.13.0 build
> tsc -p tsconfig.json
```

### Adversarial Probe Receipt — 2026-12-28T09:46:50.634Z
- Code Fingerprint: `7e5dd8c56cc08dc2` (unchanged before/after probe)
- Probe Hash: `495ebb1d69aea913` | Cases: 4 | Assertions: 11 | Result: **PASS** (exit 0, 3814ms)
- Files: specrule/changes/v0131-w7-longrun-perf-precision-polyglot-fixes/.probes/__sr_probe_adversarial.test.ts
```text
[1m[30m[46m RUN [49m[39m[22m [36mv5.1.2 [39m[90mF:/ZcodeProject/SpecRule[39m

 [32m✓[39m specrule/changes/v0131-w7-longrun-perf-precision-polyglot-fixes/.probes/__sr_probe_adversarial.test.ts [2m([22m[2m4 tests[22m[2m)[22m[33m 1953[2mms[22m[39m
   [32m✓[39m v0131-w7 adversarial blind probe [2m(4)[22m
     [33m[2m✓[22m[39m [S3] readGitLivingSpecBlobsBatch 中文多字节/空文件/无尾换行与嵌套子目录过滤[33m 753[2mms[22m[39m
     [33m[2m✓[22m[39m [S4][S5][S6] SessionStart 活跃域优先与URL过滤、共享目录精确消歧、CRLF+2行统计[33m 1029[2mms[22m[39m

[2m Test Files [22m [1m[32m1 passed[39m[22m[90m (1)[39m
[2m      Tests [22m [1m[32m4 passed[39m[22m[90m (4)[39m
[2m   Start at [22m 17:46:47
[2m   Duration [22m 2.63s[2m (tests 80%, transform 11%, import 10%)[22m
```

<!-- SPECRULE:REVIEW:START -->
### Two-Stage Review Record — 2026-12-28T09:47:16.019Z
- Workspace Fingerprint: `7e5dd8c56cc08dc2`
- Artifacts Fingerprint: `69f95efa041c1d92`
- Review Tier: `strict` (computed: `strict`, reviewer: `subagent`)
- Stage 1 Spec Compliance: PASS
- Stage 2 Code Quality: PASS
- Notes: Wave 7 ultra-long-horizon real pain-point fixes verified by Helium R1+R2 GO and STRICT blind probe PASS (4 cases / 11 assertions)
<!-- SPECRULE:REVIEW:END -->
