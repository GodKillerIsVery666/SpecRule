# Verification Evidence: v0120-lossless-spec-split-and-eval

### Adversarial Probe Receipt — 2026-12-24T03:15:14.463Z
- Code Fingerprint: `cb9cea4984db7ca8` (unchanged before/after probe)
- Probe Hash: `002509ad9982d6f6` | Cases: 3 | Assertions: 11 | Result: **FAIL** (exit 1, 6883ms)
- Files: specrule/changes/v0120-lossless-spec-split-and-eval/.probes/__sr_probe_v0120_blind_audit.test.ts
```text
[36m [2m❯[22m specrule/changes/v0120-lossless-spec-split-and-eval/.probes/__sr_probe_v0120_blind_audit.test.ts:[2m129:42[22m[39m
    [90m127|[39m     fs[33m.[39m[34mappendFileSync[39m(path[33m.[39m[34mjoin[39m(app[33m,[39m [32m'README.md'[39m)[33m,[39m [32m'note\n'[39m[33m,[39m [32m'utf8'[39m)[33m;[39m
    [90m128|[39m     [35mconst[39m hUnmatched [33m=[39m [34mbuildHandoffSummary[39m(app[33m,[39m undefined[33m,[39m [32m'en'[39m)[33m;[39m
    [90m129|[39m     [34mexpect[39m(hUnmatched[33m.[39minvariants[33m.[39mlength)[33m.[39m[34mtoBeGreaterThan[39m([34m0[39m)[33m;[39m
    [90m   |[39m                                          [31m^[39m
    [90m130|[39m
    [90m131|[39m     // Monorepo dirty file in billing MUST match [billing] AND recall …

[31m[2m⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯[3/3]⎯[22m[39m


[2m Test Files [22m [1m[31m1 failed[39m[22m[90m (1)[39m
[2m      Tests [22m [1m[31m3 failed[39m[22m[90m (3)[39m
[2m   Start at [22m 11:15:08
[2m   Duration [22m 5.18s[2m (import 40%, tests 35%, transform 25%)[22m
```

### Adversarial Probe Receipt — 2026-12-24T03:18:15.165Z
- Code Fingerprint: `fd8388fe1325c532` (unchanged before/after probe)
- Probe Hash: `002509ad9982d6f6` | Cases: 3 | Assertions: 11 | Result: **FAIL** (exit 1, 4781ms)
- Files: specrule/changes/v0120-lossless-spec-split-and-eval/.probes/__sr_probe_v0120_blind_audit.test.ts
```text
[36m [2m❯[22m specrule/changes/v0120-lossless-spec-split-and-eval/.probes/__sr_probe_v0120_blind_audit.test.ts:[2m107:25[22m[39m
    [90m105|[39m     const nextUmb = fs.readFileSync(path.join(dir, 'specrule', 'specs'…
    [90m106|[39m     [34mexpect[39m((nextUmb[33m.[39m[34mmatch[39m([36m/-->/g[39m) [33m??[39m [])[33m.[39mlength)[33m.[39m[34mtoBe[39m([34m1[39m)[33m;[39m
    [90m107|[39m     [34mexpect[39m(nextUmb)[33m.[39mnot[33m.[39m[34mtoMatch[39m([36m/^\s*\/eval\\\(/m[39m)[33m;[39m
    [90m   |[39m                         [31m^[39m
    [90m108|[39m   })[33m;[39m
    [90m109|[39m

[31m[2m⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯[1/1]⎯[22m[39m


[2m Test Files [22m [1m[31m1 failed[39m[22m[90m (1)[39m
[2m      Tests [22m [1m[31m1 failed[39m[22m[2m | [22m[1m[32m2 passed[39m[22m[90m (3)[39m
[2m   Start at [22m 11:18:11
[2m   Duration [22m 3.11s[2m (tests 73%, transform 13%, import 13%)[22m
```

### Adversarial Probe Receipt — 2026-12-24T03:19:21.570Z
- Code Fingerprint: `5daadb33d0580799` (unchanged before/after probe)
- Probe Hash: `002509ad9982d6f6` | Cases: 3 | Assertions: 11 | Result: **PASS** (exit 0, 4584ms)
- Files: specrule/changes/v0120-lossless-spec-split-and-eval/.probes/__sr_probe_v0120_blind_audit.test.ts
```text
[1m[30m[46m RUN [49m[39m[22m [36mv5.1.2 [39m[90mF:/ZcodeProject/SpecRule[39m

 [32m✓[39m specrule/changes/v0120-lossless-spec-split-and-eval/.probes/__sr_probe_v0120_blind_audit.test.ts [2m([22m[2m3 tests[22m[2m)[22m[33m 2078[2mms[22m[39m
   [32m✓[39m v0.12.0 blind adversarial probe (P0/P1 audit verification) [2m(3)[22m
     [33m[2m✓[22m[39m [S2] blocks corrupt spec-index overwrite, non-numeric maxLines bloat bypass, and trailing/contracts data loss[33m 383[2mms[22m[39m
     [33m[2m✓[22m[39m [S5] blocks active-change conflict on append target and preserves multiline preamble guardrails cleanly[33m 320[2mms[22m[39m
     [33m[2m✓[22m[39m [S3] resolves monorepo relPrefix in handoff, preserves invariants on unmatched dirty files, and recalls global guardrails across capabilities[33m 1372[2mms[22m[39m

[2m Test Files [22m [1m[32m1 passed[39m[22m[90m (1)[39m
[2m      Tests [22m [1m[32m3 passed[39m[22m[90m (3)[39m
[2m   Start at [22m 11:19:18
[2m   Duration [22m 2.89s[2m (tests 80%, transform 11%, import 9%)[22m
```

### Adversarial Probe Receipt — 2026-12-24T03:21:26.092Z
- Code Fingerprint: `1baef347365c064d` (unchanged before/after probe)
- Probe Hash: `002509ad9982d6f6` | Cases: 3 | Assertions: 11 | Result: **PASS** (exit 0, 3297ms)
- Files: specrule/changes/v0120-lossless-spec-split-and-eval/.probes/__sr_probe_v0120_blind_audit.test.ts
```text
[1m[30m[46m RUN [49m[39m[22m [36mv5.1.2 [39m[90mF:/ZcodeProject/SpecRule[39m

 [32m✓[39m specrule/changes/v0120-lossless-spec-split-and-eval/.probes/__sr_probe_v0120_blind_audit.test.ts [2m([22m[2m3 tests[22m[2m)[22m[33m 1493[2mms[22m[39m
   [32m✓[39m v0.12.0 blind adversarial probe (P0/P1 audit verification) [2m(3)[22m
     [33m[2m✓[22m[39m [S3] resolves monorepo relPrefix in handoff, preserves invariants on unmatched dirty files, and recalls global guardrails across capabilities[33m 1002[2mms[22m[39m

[2m Test Files [22m [1m[32m1 passed[39m[22m[90m (1)[39m
[2m      Tests [22m [1m[32m3 passed[39m[22m[90m (3)[39m
[2m   Start at [22m 11:21:23
[2m   Duration [22m 2.03s[2m (tests 81%, transform 10%, import 9%)[22m
```

### Adversarial Probe Receipt — 2026-12-24T03:22:08.007Z
- Code Fingerprint: `202e8a15aa0b9e42` (unchanged before/after probe)
- Probe Hash: `002509ad9982d6f6` | Cases: 3 | Assertions: 11 | Result: **PASS** (exit 0, 3382ms)
- Files: specrule/changes/v0120-lossless-spec-split-and-eval/.probes/__sr_probe_v0120_blind_audit.test.ts
```text
[1m[30m[46m RUN [49m[39m[22m [36mv5.1.2 [39m[90mF:/ZcodeProject/SpecRule[39m

 [32m✓[39m specrule/changes/v0120-lossless-spec-split-and-eval/.probes/__sr_probe_v0120_blind_audit.test.ts [2m([22m[2m3 tests[22m[2m)[22m[33m 1679[2mms[22m[39m
   [32m✓[39m v0.12.0 blind adversarial probe (P0/P1 audit verification) [2m(3)[22m
     [33m[2m✓[22m[39m [S3] resolves monorepo relPrefix in handoff, preserves invariants on unmatched dirty files, and recalls global guardrails across capabilities[33m 1137[2mms[22m[39m

[2m Test Files [22m [1m[32m1 passed[39m[22m[90m (1)[39m
[2m      Tests [22m [1m[32m3 passed[39m[22m[90m (3)[39m
[2m   Start at [22m 11:22:05
[2m   Duration [22m 2.26s[2m (tests 81%, transform 10%, import 9%)[22m
```

<!-- Machine-parsed section: keep headings and PASS/FAIL labels in English -->
### Verification Run — 2026-12-24T03:26:06.300Z
- Spec Validation: PASS (0 issue(s))
- Workspace Fingerprint: `202e8a15aa0b9e42`
- **Test** (`npm test`): **FAIL** (exit 1, 208085ms)
```text
[36m [2m❯[22m tests/v0120-post-compaction-eval.test.ts:[2m10:20[22m[39m
    [90m  8|[39m   it('[S4] executes scripts/eval-post-compaction.mjs across all 5 adve…
    [90m  9|[39m     const scriptPath = path.join(repoRoot, 'scripts', 'eval-post-compa…
    [90m 10|[39m     const stdout = execFileSync(process.execPath, [scriptPath, '--json…
    [90m   |[39m                    [31m^[39m
    [90m 11|[39m       cwd[33m:[39m repoRoot[33m,[39m
    [90m 12|[39m       encoding[33m:[39m [32m'utf8'[39m[33m,[39m

[31m[2m⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯[10/10]⎯[22m[39m


[2m Test Files [22m [1m[31m10 failed[39m[22m[2m | [22m[1m[32m77 passed[39m[22m[90m (87)[39m
[2m      Tests [22m [1m[31m10 failed[39m[22m[2m | [22m[1m[32m399 passed[39m[22m[2m | [22m[33m5 skipped[39m[90m (414)[39m
[2m   Start at [22m 11:22:34
[2m   Duration [22m 202.25s[2m (tests 99%, import 1%)[22m
```
- **Lint** (`npm run typecheck`): **PASS** (exit 0, 4058ms)
```text
> specrule@0.12.0 typecheck
> tsc --noEmit
```
- **Build** (`npm run build`): **PASS** (exit 0, 5404ms)
```text
> specrule@0.12.0 build
> tsc -p tsconfig.json
```

### Adversarial Probe Receipt — 2026-12-24T03:29:08.713Z
- Code Fingerprint: `389f9743832a8452` (unchanged before/after probe)
- Probe Hash: `002509ad9982d6f6` | Cases: 3 | Assertions: 11 | Result: **PASS** (exit 0, 4586ms)
- Files: specrule/changes/v0120-lossless-spec-split-and-eval/.probes/__sr_probe_v0120_blind_audit.test.ts
```text
[1m[30m[46m RUN [49m[39m[22m [36mv5.1.2 [39m[90mF:/ZcodeProject/SpecRule[39m

 [32m✓[39m specrule/changes/v0120-lossless-spec-split-and-eval/.probes/__sr_probe_v0120_blind_audit.test.ts [2m([22m[2m3 tests[22m[2m)[22m[33m 2182[2mms[22m[39m
   [32m✓[39m v0.12.0 blind adversarial probe (P0/P1 audit verification) [2m(3)[22m
     [33m[2m✓[22m[39m [S2] blocks corrupt spec-index overwrite, non-numeric maxLines bloat bypass, and trailing/contracts data loss[33m 378[2mms[22m[39m
     [33m[2m✓[22m[39m [S5] blocks active-change conflict on append target and preserves multiline preamble guardrails cleanly[33m 310[2mms[22m[39m
     [33m[2m✓[22m[39m [S3] resolves monorepo relPrefix in handoff, preserves invariants on unmatched dirty files, and recalls global guardrails across capabilities[33m 1492[2mms[22m[39m

[2m Test Files [22m [1m[32m1 passed[39m[22m[90m (1)[39m
[2m      Tests [22m [1m[32m3 passed[39m[22m[90m (3)[39m
[2m   Start at [22m 11:29:05
[2m   Duration [22m 2.89s[2m (tests 83%, import 9%, transform 8%)[22m
```

<!-- Machine-parsed section: keep headings and PASS/FAIL labels in English -->
### Verification Run — 2026-12-24T03:32:40.218Z
- Spec Validation: PASS (0 issue(s))
- Workspace Fingerprint: `389f9743832a8452`
- **Test** (`npm test`): **FAIL** (exit 1, 197052ms)
```text
[36m [2m❯[22m tests/v0120-post-compaction-eval.test.ts:[2m10:20[22m[39m
    [90m  8|[39m   it('[S4] executes scripts/eval-post-compaction.mjs across all 5 adve…
    [90m  9|[39m     const scriptPath = path.join(repoRoot, 'scripts', 'eval-post-compa…
    [90m 10|[39m     const stdout = execFileSync(process.execPath, [scriptPath, '--json…
    [90m   |[39m                    [31m^[39m
    [90m 11|[39m       cwd[33m:[39m repoRoot[33m,[39m
    [90m 12|[39m       encoding[33m:[39m [32m'utf8'[39m[33m,[39m

[31m[2m⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯[2/2]⎯[22m[39m


[2m Test Files [22m [1m[31m2 failed[39m[22m[2m | [22m[1m[32m85 passed[39m[22m[90m (87)[39m
[2m      Tests [22m [1m[31m2 failed[39m[22m[2m | [22m[1m[32m407 passed[39m[22m[2m | [22m[33m5 skipped[39m[90m (414)[39m
[2m   Start at [22m 11:29:18
[2m   Duration [22m 188.45s[2m (tests 99%, import 1%)[22m
```
- **Lint** (`npm run typecheck`): **PASS** (exit 0, 5773ms)
```text
> specrule@0.12.0 typecheck
> tsc --noEmit
```
- **Build** (`npm run build`): **PASS** (exit 0, 7844ms)
```text
> specrule@0.12.0 build
> tsc -p tsconfig.json
```

### Adversarial Probe Receipt — 2026-12-24T03:36:04.720Z
- Code Fingerprint: `6b75e4d7e764edaa` (unchanged before/after probe)
- Probe Hash: `002509ad9982d6f6` | Cases: 3 | Assertions: 11 | Result: **PASS** (exit 0, 4572ms)
- Files: specrule/changes/v0120-lossless-spec-split-and-eval/.probes/__sr_probe_v0120_blind_audit.test.ts
```text
[1m[30m[46m RUN [49m[39m[22m [36mv5.1.2 [39m[90mF:/ZcodeProject/SpecRule[39m

 [32m✓[39m specrule/changes/v0120-lossless-spec-split-and-eval/.probes/__sr_probe_v0120_blind_audit.test.ts [2m([22m[2m3 tests[22m[2m)[22m[33m 2212[2mms[22m[39m
   [32m✓[39m v0.12.0 blind adversarial probe (P0/P1 audit verification) [2m(3)[22m
     [33m[2m✓[22m[39m [S2] blocks corrupt spec-index overwrite, non-numeric maxLines bloat bypass, and trailing/contracts data loss[33m 352[2mms[22m[39m
     [33m[2m✓[22m[39m [S5] blocks active-change conflict on append target and preserves multiline preamble guardrails cleanly[33m 309[2mms[22m[39m
     [33m[2m✓[22m[39m [S3] resolves monorepo relPrefix in handoff, preserves invariants on unmatched dirty files, and recalls global guardrails across capabilities[33m 1550[2mms[22m[39m

[2m Test Files [22m [1m[32m1 passed[39m[22m[90m (1)[39m
[2m      Tests [22m [1m[32m3 passed[39m[22m[90m (3)[39m
[2m   Start at [22m 11:36:01
[2m   Duration [22m 2.92s[2m (tests 83%, transform 9%, import 8%)[22m
```

<!-- Machine-parsed section: keep headings and PASS/FAIL labels in English -->
### Verification Run — 2026-12-24T03:40:00.329Z
- Spec Validation: PASS (0 issue(s))
- Workspace Fingerprint: `6b75e4d7e764edaa`
- **Test** (`npm test`): **PASS** (exit 0, 224684ms)
```text
     [33m[2m✓[22m[39m previews Delta Spec merge diffs against existing living specs without mutating files[33m 374[2mms[22m[39m
     [33m[2m✓[22m[39m executes verification commands, rejects zero-command runs, and enforces streaming hang detection + CPU liveness + maxTimeoutMs[33m 17569[2mms[22m[39m
     [33m[2m✓[22m[39m content-tree fingerprint survives git add, git commit, and tasks.md checkoff, yet catches Chinese filename, spec, config, and non-Git edits[33m 5021[2mms[22m[39m
 [32m✓[39m tests/v0120-post-compaction-eval.test.ts [2m([22m[2m1 test[22m[2m)[22m[33m 93957[2mms[22m[39m
   [32m✓[39m v0.12.0 black-box CLI post-compaction deterministic behavioral evaluation [2m(1)[22m
     [33m[2m✓[22m[39m [S4] executes scripts/eval-post-compaction.mjs across all 5 adversarial scenarios with 0 false positives[33m 93954[2mms[22m[39m
 [32m✓[39m tests/v0105-legacy-syntax-longevity.test.ts [2m([22m[2m4 tests[22m[2m)[22m[33m 119871[2mms[22m[39m
   [32m✓[39m v0.10.5 legacy syntax hardening, Week-3 longevity guards & multi-module manual-cmd advisor [2m(4)[22m
     [33m[2m✓[22m[39m [S3] passes 30-consecutive-archive Week-3 longevity stress test with bounded context injection, deduplicated invariants, preserved contractTests, and read-only doctor bloat warning[33m 116830[2mms[22m[39m
     [33m[2m✓[22m[39m [S4] generates read-only copy-paste multi-module manual-cmd YAML snippets (Maven, Gradle, C#, C++) without touching config.yaml or false-triggering single-module repos[33m 2977[2mms[22m[39m

[2m Test Files [22m [1m[32m87 passed[39m[22m[90m (87)[39m
[2m      Tests [22m [1m[32m409 passed[39m[22m[2m | [22m[33m5 skipped[39m[90m (414)[39m
[2m   Start at [22m 11:36:13
[2m   Duration [22m 216.34s[2m (tests 99%, import 1%)[22m
```
- **Lint** (`npm run typecheck`): **PASS** (exit 0, 4323ms)
```text
> specrule@0.12.0 typecheck
> tsc --noEmit
```
- **Build** (`npm run build`): **PASS** (exit 0, 5746ms)
```text
> specrule@0.12.0 build
> tsc -p tsconfig.json
```

<!-- SPECRULE:REVIEW:START -->
### Two-Stage Review Record — 2026-12-24T03:40:04.715Z
- Workspace Fingerprint: `6b75e4d7e764edaa`
- Artifacts Fingerprint: `20bd61e5ebc906b2`
- Review Tier: `strict` (computed: `strict`, reviewer: `subagent`)
- Stage 1 Spec Compliance: PASS
- Stage 2 Code Quality: PASS
- Notes: Verified STRICT change (16 prod file(s), probe 3 cases / 11 assertions PASS).
<!-- SPECRULE:REVIEW:END -->
