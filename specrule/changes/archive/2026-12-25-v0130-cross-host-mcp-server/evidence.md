# Verification Evidence: v0130-cross-host-mcp-server

<!-- Machine-parsed section: keep headings and PASS/FAIL labels in English -->
### Verification Run — 2026-12-25T05:50:07.417Z
- Spec Validation: PASS (0 issue(s))
- Workspace Fingerprint: `d62d19e41e309da7`
- **Test** (`npm test`): **FAIL** (exit 1, 121660ms)
```text
[36m [2m❯[22m tests/v061-probe-mounts-subagent.test.ts:[2m280:45[22m[39m
    [90m278|[39m     const skillDirs = fs.readdirSync(path.join(pkgRoot, 'skills'), { w…
    [90m279|[39m     [34mexpect[39m(skillDirs[33m.[39mlength)[33m.[39m[34mtoBe[39m([34m10[39m)[33m;[39m
    [90m280|[39m     [34mexpect[39m([34mcreateProgram[39m()[33m.[39mcommands[33m.[39mlength)[33m.[39m[34mtoBeLessThanOrEqual[39m([34m25[39m)[33m;[39m
    [90m   |[39m                                             [31m^[39m
    [90m281|[39m   })[33m;[39m
    [90m282|[39m

[31m[2m⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯[3/3]⎯[22m[39m


[2m Test Files [22m [1m[31m3 failed[39m[22m[2m | [22m[1m[32m90 passed[39m[22m[90m (93)[39m
[2m      Tests [22m [1m[31m3 failed[39m[22m[2m | [22m[1m[32m457 passed[39m[22m[2m | [22m[33m5 skipped[39m[90m (465)[39m
[2m   Start at [22m 13:48:02
[2m   Duration [22m 116.83s[2m (tests 99%, import 1%)[22m
```
- **Lint** (`npm run typecheck`): **PASS** (exit 0, 3559ms)
```text
> specrule@0.12.4 typecheck
> tsc --noEmit
```
- **Build** (`npm run build`): **PASS** (exit 0, 4802ms)
```text
> specrule@0.12.4 build
> tsc -p tsconfig.json
```

<!-- Machine-parsed section: keep headings and PASS/FAIL labels in English -->
### Verification Run — 2026-12-25T06:00:39.689Z
- Spec Validation: PASS (0 issue(s))
- Workspace Fingerprint: `be1296483b7690eb`
- **Test** (`npm test`): **PASS** (exit 0, 130571ms)
```text
     [33m[2m✓[22m[39m [S2] allows trusted-base targeted RED specialization (cargo/vitest/pytest/go) with shell:false while blocking untrusted repos and injection/config flags[33m 5002[2mms[22m[39m
     [33m[2m✓[22m[39m [S3] tolerates benign additive top-level helpers (TS/Rust) and new describe blocks after RED while strictly blocking shadowing, hooks, and wrappers[33m 9817[2mms[22m[39m
     [33m[2m✓[22m[39m [S4] recognizes Chinese quick micro-spec scenario headings (`#### 场景 [S1]:`) without false MISSING_SCENARIO warnings[33m 3213[2mms[22m[39m
     [33m[2m✓[22m[39m [S5] echoes --allow-no-red waiver in STRICT PROBE_EVIDENCE_REQUIRED Next command hint without prematurely persisting waiver[33m 12797[2mms[22m[39m
     [33m[2m✓[22m[39m [S1] [S2] [S3] [S4] [S5] locks all 17 blind-probe regressions (decoy .git, out-of-boundary root, symlinked vitest RCE, Go ./... wildcard, describe default-arg / Python globals / Go init / TS return-type helper, Chinese duplicate/traceability, and shell-safe waiver echo)[33m 7019[2mms[22m[39m
 [32m✓[39m tests/verify-and-diff.test.ts [2m([22m[2m6 tests[22m[2m)[22m[33m 21692[2mms[22m[39m
   [32m✓[39m diff preview, content-tree fingerprinting & deterministic verifier [2m(6)[22m
     [33m[2m✓[22m[39m previews Delta Spec merge diffs against existing living specs without mutating files[33m 321[2mms[22m[39m
     [33m[2m✓[22m[39m executes verification commands, rejects zero-command runs, and enforces streaming hang detection + CPU liveness + maxTimeoutMs[33m 16414[2mms[22m[39m
     [33m[2m✓[22m[39m content-tree fingerprint survives git add, git commit, and tasks.md checkoff, yet catches Chinese filename, spec, config, and non-Git edits[33m 4870[2mms[22m[39m

[2m Test Files [22m [1m[32m93 passed[39m[22m[90m (93)[39m
[2m      Tests [22m [1m[32m461 passed[39m[22m[2m | [22m[33m5 skipped[39m[90m (466)[39m
[2m   Start at [22m 13:58:21
[2m   Duration [22m 125.17s[2m (tests 98%, import 1%)[22m
```
- **Lint** (`npm run typecheck`): **PASS** (exit 0, 5775ms)
```text
> specrule@0.12.4 typecheck
> tsc --noEmit
```
- **Build** (`npm run build`): **PASS** (exit 0, 7044ms)
```text
> specrule@0.12.4 build
> tsc -p tsconfig.json
```

### Adversarial Probe Receipt — 2026-12-25T06:03:33.010Z
- Code Fingerprint: `be1296483b7690eb` (unchanged before/after probe)
- Probe Hash: `b9eb7f49dec1d297` | Cases: 4 | Assertions: 10 | Result: **FAIL** (exit 1, 8052ms)
- Files: specrule/changes/v0130-cross-host-mcp-server/.probes/__sr_probe_adversarial.test.ts
```text
[36m [2m❯[22m specrule/changes/v0130-cross-host-mcp-server/.probes/__sr_probe_adversarial.test.ts:[2m58:29[22m[39m
    [90m 56|[39m [34mafterEach[39m(() [33m=>[39m {
    [90m 57|[39m   [35mwhile[39m (procs[33m.[39mlength) procs[33m.[39m[34mpop[39m()[33m![39m[33m.[39m[34mkill[39m()[33m;[39m
    [90m 58|[39m   while (tmpDirs.length) fs.rmSync(tmpDirs.pop()!, { recursive: true, …
    [90m   |[39m                             [31m^[39m
    [90m 59|[39m })[33m;[39m
    [90m 60|[39m

[31m[2m⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯[7/7]⎯[22m[39m


[2m Test Files [22m [1m[31m1 failed[39m[22m[90m (1)[39m
[2m      Tests [22m [1m[31m4 failed[39m[22m[90m (4)[39m
[2m   Start at [22m 14:03:25
[2m   Duration [22m 6.99s[2m (tests 50%, import 31%, transform 19%)[22m
```

### Adversarial Probe Receipt — 2026-12-25T06:07:27.755Z
- Code Fingerprint: `aa9ac01827655b5b` (unchanged before/after probe)
- Probe Hash: `7743dd4a380febd1` | Cases: 4 | Assertions: 10 | Result: **PASS** (exit 0, 5879ms)
- Files: specrule/changes/v0130-cross-host-mcp-server/.probes/__sr_probe_adversarial.test.ts
```text
[1m[30m[46m RUN [49m[39m[22m [36mv5.1.2 [39m[90mF:/ZcodeProject/SpecRule[39m

 [32m✓[39m specrule/changes/v0130-cross-host-mcp-server/.probes/__sr_probe_adversarial.test.ts [2m([22m[2m4 tests[22m[2m)[22m[33m 3942[2mms[22m[39m
   [32m✓[39m v0130 blind adversarial MCP probe [2m(4)[22m
     [33m[2m✓[22m[39m [S1] enforces max-frame/parse errors and UTF-8 Content-Length framing with pure stdout[33m 1086[2mms[22m[39m
     [33m[2m✓[22m[39m [S4] rejects forbidden flags, unknown fields, and flag injection with zero disk mutation[33m 677[2mms[22m[39m
     [33m[2m✓[22m[39m [S5] blocks cwd traversal, absolute outside path, and junction escape while allowing repo subdir[33m 741[2mms[22m[39m
     [33m[2m✓[22m[39m [S2][S3] enforces --read-only trimming and blocks unverified finish even with SPECRULE_HUMAN_APPROVAL=1[33m 1435[2mms[22m[39m

[2m Test Files [22m [1m[32m1 passed[39m[22m[90m (1)[39m
[2m      Tests [22m [1m[32m4 passed[39m[22m[90m (4)[39m
[2m   Start at [22m 14:07:22
[2m   Duration [22m 4.70s[2m (tests 87%, transform 7%, import 6%)[22m
```

<!-- Machine-parsed section: keep headings and PASS/FAIL labels in English -->
### Verification Run — 2026-12-25T06:10:25.790Z
- Spec Validation: PASS (0 issue(s))
- Workspace Fingerprint: `aa9ac01827655b5b`
- **Test** (`npm test`): **PASS** (exit 0, 128665ms)
```text
     [33m[2m✓[22m[39m [S1] allows managed-block writes inside repos under symlinked OS/workspace ancestor dirs while still blocking in-repo deep symlinks[33m 1472[2mms[22m[39m
     [33m[2m✓[22m[39m [S2] allows trusted-base targeted RED specialization (cargo/vitest/pytest/go) with shell:false while blocking untrusted repos and injection/config flags[33m 4912[2mms[22m[39m
     [33m[2m✓[22m[39m [S3] tolerates benign additive top-level helpers (TS/Rust) and new describe blocks after RED while strictly blocking shadowing, hooks, and wrappers[33m 10006[2mms[22m[39m
     [33m[2m✓[22m[39m [S4] recognizes Chinese quick micro-spec scenario headings (`#### 场景 [S1]:`) without false MISSING_SCENARIO warnings[33m 3553[2mms[22m[39m
     [33m[2m✓[22m[39m [S5] echoes --allow-no-red waiver in STRICT PROBE_EVIDENCE_REQUIRED Next command hint without prematurely persisting waiver[33m 11705[2mms[22m[39m
     [33m[2m✓[22m[39m [S1] [S2] [S3] [S4] [S5] locks all 17 blind-probe regressions (decoy .git, out-of-boundary root, symlinked vitest RCE, Go ./... wildcard, describe default-arg / Python globals / Go init / TS return-type helper, Chinese duplicate/traceability, and shell-safe waiver echo)[33m 6285[2mms[22m[39m
 [32m✓[39m tests/verify-and-diff.test.ts [2m([22m[2m6 tests[22m[2m)[22m[33m 19974[2mms[22m[39m
   [32m✓[39m diff preview, content-tree fingerprinting & deterministic verifier [2m(6)[22m
     [33m[2m✓[22m[39m executes verification commands, rejects zero-command runs, and enforces streaming hang detection + CPU liveness + maxTimeoutMs[33m 15560[2mms[22m[39m
     [33m[2m✓[22m[39m content-tree fingerprint survives git add, git commit, and tasks.md checkoff, yet catches Chinese filename, spec, config, and non-Git edits[33m 4156[2mms[22m[39m

[2m Test Files [22m [1m[32m93 passed[39m[22m[90m (93)[39m
[2m      Tests [22m [1m[32m461 passed[39m[22m[2m | [22m[33m5 skipped[39m[90m (466)[39m
[2m   Start at [22m 14:08:12
[2m   Duration [22m 122.80s[2m (tests 98%, import 1%)[22m
```
- **Lint** (`npm run typecheck`): **PASS** (exit 0, 4654ms)
```text
> specrule@0.12.4 typecheck
> tsc --noEmit
```
- **Build** (`npm run build`): **PASS** (exit 0, 5869ms)
```text
> specrule@0.12.4 build
> tsc -p tsconfig.json
```

<!-- SPECRULE:REVIEW:START -->
### Two-Stage Review Record — 2026-12-25T06:11:30.946Z
- Workspace Fingerprint: `aa9ac01827655b5b`
- Artifacts Fingerprint: `6e615c1e5fbafcde`
- Review Tier: `strict` (computed: `strict`, reviewer: `subagent`)
- Stage 1 Spec Compliance: PASS
- Stage 2 Code Quality: PASS
- Notes: Helium 2-round blind red-team GO (C1/C2/H1-H5/HIGH-R1/M1-M5 fixed) + blind black-box probe 4/4 PASS (caught & fixed non-Git subdir cwd root discovery) + 4-model Roundtable v108-mcp 4/4 GO + 95/95 suites green
<!-- SPECRULE:REVIEW:END -->
