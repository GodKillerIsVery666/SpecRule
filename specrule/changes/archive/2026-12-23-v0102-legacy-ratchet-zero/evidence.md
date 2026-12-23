# Verification Evidence: v0102-legacy-ratchet-zero

### Adversarial Probe Receipt — 2026-12-23T07:42:03.520Z
- Code Fingerprint: `e3c02e301d25956c` (unchanged before/after probe)
- Probe Hash: `4d3bbe9343a36784` | Cases: 4 | Assertions: 11 | Result: **FAIL** (exit 1, 12153ms)
- Files: specrule/changes/v0102-legacy-ratchet-zero/.probes/__sr_probe_v0102_ratchet_zero.test.ts
```text
[36m [2m❯[22m specrule/changes/v0102-legacy-ratchet-zero/.probes/__sr_probe_v0102_ratchet_zero.test.ts:[2m96:37[22m[39m
    [90m 94|[39m     const guardRes = checkForbidGuardrails(tmp, ['src/auth/token-signe…
    [90m 95|[39m     [34mexpect[39m({
    [90m 96|[39m       dirBlocked: dirRes.violations.length > 0, redosSafe: isSafeGuard…
    [90m   |[39m                                     [31m^[39m
    [90m 97|[39m       guardOk[33m:[39m guardRes[33m.[39mok[33m,[39m guardCode[33m:[39m guardRes[33m.[39mviolations[[34m0[39m][33m?.[39mcode
    [90m 98|[39m     }).toEqual({ dirBlocked: true, redosSafe: false, guardOk: false, g…

[31m[2m⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯[1/1]⎯[22m[39m


[2m Test Files [22m [1m[31m1 failed[39m[22m[90m (1)[39m
[2m      Tests [22m [1m[31m1 failed[39m[22m[2m | [22m[1m[32m3 passed[39m[22m[90m (4)[39m
[2m   Start at [22m 15:41:52
[2m   Duration [22m 10.50s[2m (tests 62%, import 23%, transform 15%)[22m
```

### Adversarial Probe Receipt — 2026-12-23T07:43:13.975Z
- Code Fingerprint: `e3c02e301d25956c` (unchanged before/after probe)
- Probe Hash: `2250bc10d5c13b17` | Cases: 4 | Assertions: 11 | Result: **FAIL** (exit 1, 9241ms)
- Files: specrule/changes/v0102-legacy-ratchet-zero/.probes/__sr_probe_v0102_ratchet_zero.test.ts
```text
[36m [2m❯[22m specrule/changes/v0102-legacy-ratchet-zero/.probes/__sr_probe_v0102_ratchet_zero.test.ts:[2m100:8[22m[39m
    [90m 98|[39m       dirBlocked: dirRes.rejectedReasons.some((r) => r.includes('inval…
    [90m 99|[39m       guardOk[33m:[39m guardRes[33m.[39mok[33m,[39m guardCode[33m:[39m guardRes[33m.[39mviolations[[34m0[39m][33m?.[39mcode
    [90m100|[39m     }).toEqual({ dirBlocked: true, redosSafe: false, guardOk: false, g…
    [90m   |[39m        [31m^[39m
    [90m101|[39m   })[33m;[39m
    [90m102|[39m

[31m[2m⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯[1/1]⎯[22m[39m


[2m Test Files [22m [1m[31m1 failed[39m[22m[90m (1)[39m
[2m      Tests [22m [1m[31m1 failed[39m[22m[2m | [22m[1m[32m3 passed[39m[22m[90m (4)[39m
[2m   Start at [22m 15:43:05
[2m   Duration [22m 7.71s[2m (tests 91%, transform 5%, import 4%)[22m
```

### Adversarial Probe Receipt — 2026-12-23T07:46:54.685Z
- Code Fingerprint: `659f3128e630cf35` (unchanged before/after probe)
- Probe Hash: `2faaa749415124ef` | Cases: 4 | Assertions: 11 | Result: **PASS** (exit 0, 8206ms)
- Files: specrule/changes/v0102-legacy-ratchet-zero/.probes/__sr_probe_v0102_ratchet_zero.test.ts
```text
[1m[30m[46m RUN [49m[39m[22m [36mv5.1.2 [39m[90mF:/ZcodeProject/SpecRule[39m

 [32m✓[39m specrule/changes/v0102-legacy-ratchet-zero/.probes/__sr_probe_v0102_ratchet_zero.test.ts [2m([22m[2m4 tests[22m[2m)[22m[33m 5773[2mms[22m[39m
   [32m✓[39m v0.10.2 blind adversarial probe [2m(4)[22m
     [33m[2m✓[22m[39m [S2] preserves validator conflict/fence detection, review-planner strict tiering, and spec-index guardrails[33m 1427[2mms[22m[39m
     [33m[2m✓[22m[39m [S2] preserves installer --local git-exclude isolation and blocks symlink/junction escape attacks[33m 4267[2mms[22m[39m

[2m Test Files [22m [1m[32m1 passed[39m[22m[90m (1)[39m
[2m      Tests [22m [1m[32m4 passed[39m[22m[90m (4)[39m
[2m   Start at [22m 15:46:47
[2m   Duration [22m 6.68s[2m (tests 89%, transform 6%, import 5%)[22m
```

<!-- Machine-parsed section: keep headings and PASS/FAIL labels in English -->
### Verification Run — 2026-12-23T07:52:36.234Z
- Spec Validation: PASS (0 issue(s))
- Workspace Fingerprint: `b1916259dbcd7c93`
- **Test** (`npm test`): **PASS** (exit 0, 128616ms)
```text
     [33m[2m✓[22m[39m [S1] allows managed-block writes inside repos under symlinked OS/workspace ancestor dirs while still blocking in-repo deep symlinks[33m 2039[2mms[22m[39m
     [33m[2m✓[22m[39m [S2] allows trusted-base targeted RED specialization (cargo/vitest/pytest/go) with shell:false while blocking untrusted repos and injection/config flags[33m 12293[2mms[22m[39m
     [33m[2m✓[22m[39m [S3] tolerates benign additive top-level helpers (TS/Rust) and new describe blocks after RED while strictly blocking shadowing, hooks, and wrappers[33m 12965[2mms[22m[39m
     [33m[2m✓[22m[39m [S4] recognizes Chinese quick micro-spec scenario headings (`#### 场景 [S1]:`) without false MISSING_SCENARIO warnings[33m 4458[2mms[22m[39m
     [33m[2m✓[22m[39m [S5] echoes --allow-no-red waiver in STRICT PROBE_EVIDENCE_REQUIRED Next command hint without prematurely persisting waiver[33m 10752[2mms[22m[39m
     [33m[2m✓[22m[39m [S1] [S2] [S3] [S4] [S5] locks all 17 blind-probe regressions (decoy .git, out-of-boundary root, symlinked vitest RCE, Go ./... wildcard, describe default-arg / Python globals / Go init / TS return-type helper, Chinese duplicate/traceability, and shell-safe waiver echo)[33m 6861[2mms[22m[39m
 [32m✓[39m tests/verify-and-diff.test.ts [2m([22m[2m6 tests[22m[2m)[22m[33m 21455[2mms[22m[39m
   [32m✓[39m diff preview, content-tree fingerprinting & deterministic verifier [2m(6)[22m
     [33m[2m✓[22m[39m executes verification commands, rejects zero-command runs, and enforces streaming hang detection + CPU liveness + maxTimeoutMs[33m 16463[2mms[22m[39m
     [33m[2m✓[22m[39m content-tree fingerprint survives git add, git commit, and tasks.md checkoff, yet catches Chinese filename, spec, config, and non-Git edits[33m 4644[2mms[22m[39m

[2m Test Files [22m [1m[32m64 passed[39m[22m[90m (64)[39m
[2m      Tests [22m [1m[32m321 passed[39m[22m[2m | [22m[33m5 skipped[39m[90m (326)[39m
[2m   Start at [22m 15:50:23
[2m   Duration [22m 122.11s[2m (tests 98%, import 1%)[22m
```
- **Lint** (`npm run typecheck`): **PASS** (exit 0, 4590ms)
```text
> specrule@0.10.2 typecheck
> tsc --noEmit
```
- **Build** (`npm run build`): **PASS** (exit 0, 5726ms)
```text
> specrule@0.10.2 build
> tsc -p tsconfig.json
```

### Adversarial Probe Receipt — 2026-12-23T07:53:01.162Z
- Code Fingerprint: `b1916259dbcd7c93` (unchanged before/after probe)
- Probe Hash: `2faaa749415124ef` | Cases: 4 | Assertions: 11 | Result: **PASS** (exit 0, 8488ms)
- Files: specrule/changes/v0102-legacy-ratchet-zero/.probes/__sr_probe_v0102_ratchet_zero.test.ts
```text
[1m[30m[46m RUN [49m[39m[22m [36mv5.1.2 [39m[90mF:/ZcodeProject/SpecRule[39m

 [32m✓[39m specrule/changes/v0102-legacy-ratchet-zero/.probes/__sr_probe_v0102_ratchet_zero.test.ts [2m([22m[2m4 tests[22m[2m)[22m[33m 6143[2mms[22m[39m
   [32m✓[39m v0.10.2 blind adversarial probe [2m(4)[22m
     [33m[2m✓[22m[39m [S2] preserves validator conflict/fence detection, review-planner strict tiering, and spec-index guardrails[33m 1556[2mms[22m[39m
     [33m[2m✓[22m[39m [S2] preserves installer --local git-exclude isolation and blocks symlink/junction escape attacks[33m 4496[2mms[22m[39m

[2m Test Files [22m [1m[32m1 passed[39m[22m[90m (1)[39m
[2m      Tests [22m [1m[32m4 passed[39m[22m[90m (4)[39m
[2m   Start at [22m 15:52:53
[2m   Duration [22m 6.91s[2m (tests 92%, transform 4%, import 4%)[22m
```

<!-- SPECRULE:REVIEW:START -->
### Two-Stage Review Record — 2026-12-23T07:54:38.495Z
- Workspace Fingerprint: `b1916259dbcd7c93`
- Artifacts Fingerprint: `1baf1c42d82a5f4b`
- Review Tier: `strict` (computed: `strict`, reviewer: `subagent`)
- Stage 1 Spec Compliance: PASS
- Stage 2 Code Quality: PASS
- Notes: Roundtable v70 unanimous GO (Opus 5.6 x Fable 5.2 x Neon); blind audit 0 P0/0 P1/0 P2 (probe 2faaa749415124ef 4/4 PASS 11 assertions); 100% src/ <= 800 lines zero legacy ratchets.
<!-- SPECRULE:REVIEW:END -->
