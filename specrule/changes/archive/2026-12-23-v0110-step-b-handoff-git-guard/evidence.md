# Verification Evidence: v0110-step-b-handoff-git-guard

### Adversarial Probe Receipt — 2026-12-23T11:57:51.014Z
- Code Fingerprint: `012e81b6c27e5f30` (unchanged before/after probe)
- Probe Hash: `f3be8c4a53e0bad3` | Cases: 3 | Assertions: 11 | Result: **FAIL** (exit 1, 3941ms)
- Files: specrule/changes/v0110-step-b-handoff-git-guard/.probes/__sr_probe_v0110_step_b_audit.test.ts
```text
[36m [2m❯[22m specrule/changes/v0110-step-b-handoff-git-guard/.probes/__sr_probe_v0110_step_b_audit.test.ts:[2m72:77[22m[39m
    [90m 70|[39m     fs[33m.[39m[34mwriteFileSync[39m(bomHook[33m,[39m bomBody[33m,[39m [32m'utf8'[39m)[33m;[39m
    [90m 71|[39m     [35mconst[39m rBom [33m=[39m [34minstallGitGuard[39m(dirBom)[33m;[39m
    [90m 72|[39m     expect({ status: rBom.status, body: fs.readFileSync(bomHook, 'utf8…
    [90m   |[39m                                                                             [31m^[39m
    [90m 73|[39m       status[33m:[39m [32m'skipped-non-shell-hook'[39m[33m,[39m
    [90m 74|[39m       body[33m:[39m bomBody

[31m[2m⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯[3/3]⎯[22m[39m


[2m Test Files [22m [1m[31m1 failed[39m[22m[90m (1)[39m
[2m      Tests [22m [1m[31m3 failed[39m[22m[90m (3)[39m
[2m   Start at [22m 19:57:47
[2m   Duration [22m 2.98s[2m (import 51%, transform 25%, tests 24%)[22m
```

### Adversarial Probe Receipt — 2026-12-23T12:00:10.022Z
- Code Fingerprint: `c70bb61298dc4858` (unchanged before/after probe)
- Probe Hash: `f3be8c4a53e0bad3` | Cases: 3 | Assertions: 11 | Result: **PASS** (exit 0, 3372ms)
- Files: specrule/changes/v0110-step-b-handoff-git-guard/.probes/__sr_probe_v0110_step_b_audit.test.ts
```text
[1m[30m[46m RUN [49m[39m[22m [36mv5.1.2 [39m[90mF:/ZcodeProject/SpecRule[39m

 [32m✓[39m specrule/changes/v0110-step-b-handoff-git-guard/.probes/__sr_probe_v0110_step_b_audit.test.ts [2m([22m[2m3 tests[22m[2m)[22m[33m 1693[2mms[22m[39m
   [32m✓[39m v0.11.0 Step B blind adversarial probe (Helium independent audit) [2m(3)[22m
     [33m[2m✓[22m[39m [S5][Invariant] blocks +refspec force-push, branch --delete --force, sh -ec, env -i, and $() command substitution bypasses[33m 461[2mms[22m[39m
     [33m[2m✓[22m[39m [S3][S4][Invariant] skips BOM non-shell & root .husky dir hooks and preserves CRLF sh hooks byte-for-byte[33m 957[2mms[22m[39m

[2m Test Files [22m [1m[32m1 passed[39m[22m[90m (1)[39m
[2m      Tests [22m [1m[32m3 passed[39m[22m[90m (3)[39m
[2m   Start at [22m 20:00:07
[2m   Duration [22m 2.24s[2m (tests 81%, transform 9%, import 9%)[22m
```

<!-- Machine-parsed section: keep headings and PASS/FAIL labels in English -->
### Verification Run — 2026-12-23T12:03:31.939Z
- Spec Validation: PASS (0 issue(s))
- Workspace Fingerprint: `5c0086a966077535`
- **Test** (`npm test`): **FAIL** (exit 1, 139034ms)
```text
[36m [2m❯[22m tests/v061-probe-mounts-subagent.test.ts:[2m280:45[22m[39m
    [90m278|[39m     const skillDirs = fs.readdirSync(path.join(pkgRoot, 'skills'), { w…
    [90m279|[39m     [34mexpect[39m(skillDirs[33m.[39mlength)[33m.[39m[34mtoBe[39m([34m10[39m)[33m;[39m
    [90m280|[39m     [34mexpect[39m([34mcreateProgram[39m()[33m.[39mcommands[33m.[39mlength)[33m.[39m[34mtoBeLessThanOrEqual[39m([34m23[39m)[33m;[39m
    [90m   |[39m                                             [31m^[39m
    [90m281|[39m   })[33m;[39m
    [90m282|[39m

[31m[2m⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯[2/2]⎯[22m[39m


[2m Test Files [22m [1m[31m2 failed[39m[22m[2m | [22m[1m[32m76 passed[39m[22m[90m (78)[39m
[2m      Tests [22m [1m[31m2 failed[39m[22m[2m | [22m[1m[32m381 passed[39m[22m[2m | [22m[33m5 skipped[39m[90m (388)[39m
[2m   Start at [22m 20:01:05
[2m   Duration [22m 134.09s[2m (tests 98%, import 1%)[22m
```
- **Lint** (`npm run typecheck`): **PASS** (exit 0, 7691ms)
```text
> specrule@0.10.7 typecheck
> tsc --noEmit
```
- **Build** (`npm run build`): **PASS** (exit 0, 4946ms)
```text
> specrule@0.10.7 build
> tsc -p tsconfig.json
```

### Adversarial Probe Receipt — 2026-12-23T12:05:15.324Z
- Code Fingerprint: `a218bdd264481c3f` (unchanged before/after probe)
- Probe Hash: `f3be8c4a53e0bad3` | Cases: 3 | Assertions: 11 | Result: **PASS** (exit 0, 18811ms)
- Files: specrule/changes/v0110-step-b-handoff-git-guard/.probes/__sr_probe_v0110_step_b_audit.test.ts
```text
[1m[30m[46m RUN [49m[39m[22m [36mv5.1.2 [39m[90mF:/ZcodeProject/SpecRule[39m

 [32m✓[39m specrule/changes/v0110-step-b-handoff-git-guard/.probes/__sr_probe_v0110_step_b_audit.test.ts [2m([22m[2m3 tests[22m[2m)[22m[33m 1892[2mms[22m[39m
   [32m✓[39m v0.11.0 Step B blind adversarial probe (Helium independent audit) [2m(3)[22m
     [33m[2m✓[22m[39m [S5][Invariant] blocks +refspec force-push, branch --delete --force, sh -ec, env -i, and $() command substitution bypasses[33m 537[2mms[22m[39m
     [33m[2m✓[22m[39m [S3][S4][Invariant] skips BOM non-shell & root .husky dir hooks and preserves CRLF sh hooks byte-for-byte[33m 1069[2mms[22m[39m

[2m Test Files [22m [1m[32m1 passed[39m[22m[90m (1)[39m
[2m      Tests [22m [1m[32m3 passed[39m[22m[90m (3)[39m
[2m   Start at [22m 20:05:11
[2m   Duration [22m 3.61s[2m (tests 55%, transform 41%, import 4%)[22m
```

<!-- Machine-parsed section: keep headings and PASS/FAIL labels in English -->
### Verification Run — 2026-12-23T12:07:28.960Z
- Spec Validation: PASS (0 issue(s))
- Workspace Fingerprint: `a218bdd264481c3f`
- **Test** (`npm test`): **PASS** (exit 0, 125933ms)
```text
     [33m[2m✓[22m[39m [S3] emits delta-only MODIFIED spec template when living spec exists and ADDED when absent (en & zh-CN)[33m 734[2mms[22m[39m
     [33m[2m✓[22m[39m [S4] invalidates reuse & blocks live when living-spec guardrails change, surfaces proactive [Active Guardrails] radar, and emits Rust #[test] probe hint[33m 3010[2mms[22m[39m
 [32m✓[39m tests/verify-and-diff.test.ts [2m([22m[2m6 tests[22m[2m)[22m[33m 19525[2mms[22m[39m
   [32m✓[39m diff preview, content-tree fingerprinting & deterministic verifier [2m(6)[22m
     [33m[2m✓[22m[39m executes verification commands, rejects zero-command runs, and enforces streaming hang detection + CPU liveness + maxTimeoutMs[33m 15871[2mms[22m[39m
     [33m[2m✓[22m[39m content-tree fingerprint survives git add, git commit, and tasks.md checkoff, yet catches Chinese filename, spec, config, and non-Git edits[33m 3373[2mms[22m[39m
 [32m✓[39m tests/v0105-legacy-syntax-longevity.test.ts [2m([22m[2m4 tests[22m[2m)[22m[33m 73473[2mms[22m[39m
   [32m✓[39m v0.10.5 legacy syntax hardening, Week-3 longevity guards & multi-module manual-cmd advisor [2m(4)[22m
     [33m[2m✓[22m[39m [S3] passes 30-consecutive-archive Week-3 longevity stress test with bounded context injection, deduplicated invariants, preserved contractTests, and read-only doctor bloat warning[33m 71276[2mms[22m[39m
     [33m[2m✓[22m[39m [S4] generates read-only copy-paste multi-module manual-cmd YAML snippets (Maven, Gradle, C#, C++) without touching config.yaml or false-triggering single-module repos[33m 2174[2mms[22m[39m

[2m Test Files [22m [1m[32m78 passed[39m[22m[90m (78)[39m
[2m      Tests [22m [1m[32m383 passed[39m[22m[2m | [22m[33m5 skipped[39m[90m (388)[39m
[2m   Start at [22m 20:05:20
[2m   Duration [22m 121.20s[2m (tests 98%, import 1%)[22m
```
- **Lint** (`npm run typecheck`): **PASS** (exit 0, 2978ms)
```text
> specrule@0.10.7 typecheck
> tsc --noEmit
```
- **Build** (`npm run build`): **PASS** (exit 0, 3929ms)
```text
> specrule@0.10.7 build
> tsc -p tsconfig.json
```

### Adversarial Probe Receipt — 2026-12-23T12:10:12.102Z
- Code Fingerprint: `d0d13f77ea4f18c4` (unchanged before/after probe)
- Probe Hash: `f3be8c4a53e0bad3` | Cases: 3 | Assertions: 11 | Result: **PASS** (exit 0, 3193ms)
- Files: specrule/changes/v0110-step-b-handoff-git-guard/.probes/__sr_probe_v0110_step_b_audit.test.ts
```text
[1m[30m[46m RUN [49m[39m[22m [36mv5.1.2 [39m[90mF:/ZcodeProject/SpecRule[39m

 [32m✓[39m specrule/changes/v0110-step-b-handoff-git-guard/.probes/__sr_probe_v0110_step_b_audit.test.ts [2m([22m[2m3 tests[22m[2m)[22m[33m 1634[2mms[22m[39m
   [32m✓[39m v0.11.0 Step B blind adversarial probe (Helium independent audit) [2m(3)[22m
     [33m[2m✓[22m[39m [S5][Invariant] blocks +refspec force-push, branch --delete --force, sh -ec, env -i, and $() command substitution bypasses[33m 440[2mms[22m[39m
     [33m[2m✓[22m[39m [S3][S4][Invariant] skips BOM non-shell & root .husky dir hooks and preserves CRLF sh hooks byte-for-byte[33m 929[2mms[22m[39m

[2m Test Files [22m [1m[32m1 passed[39m[22m[90m (1)[39m
[2m      Tests [22m [1m[32m3 passed[39m[22m[90m (3)[39m
[2m   Start at [22m 20:10:09
[2m   Duration [22m 2.13s[2m (tests 82%, transform 9%, import 8%)[22m
```

<!-- Machine-parsed section: keep headings and PASS/FAIL labels in English -->
### Verification Run — 2026-12-23T12:12:19.329Z
- Spec Validation: PASS (0 issue(s))
- Workspace Fingerprint: `d0d13f77ea4f18c4`
- **Test** (`npm test`): **PASS** (exit 0, 120107ms)
```text
     [33m[2m✓[22m[39m [S3] emits delta-only MODIFIED spec template when living spec exists and ADDED when absent (en & zh-CN)[33m 703[2mms[22m[39m
     [33m[2m✓[22m[39m [S4] invalidates reuse & blocks live when living-spec guardrails change, surfaces proactive [Active Guardrails] radar, and emits Rust #[test] probe hint[33m 2893[2mms[22m[39m
 [32m✓[39m tests/verify-and-diff.test.ts [2m([22m[2m6 tests[22m[2m)[22m[33m 19474[2mms[22m[39m
   [32m✓[39m diff preview, content-tree fingerprinting & deterministic verifier [2m(6)[22m
     [33m[2m✓[22m[39m executes verification commands, rejects zero-command runs, and enforces streaming hang detection + CPU liveness + maxTimeoutMs[33m 15859[2mms[22m[39m
     [33m[2m✓[22m[39m content-tree fingerprint survives git add, git commit, and tasks.md checkoff, yet catches Chinese filename, spec, config, and non-Git edits[33m 3398[2mms[22m[39m
 [32m✓[39m tests/v0105-legacy-syntax-longevity.test.ts [2m([22m[2m4 tests[22m[2m)[22m[33m 70022[2mms[22m[39m
   [32m✓[39m v0.10.5 legacy syntax hardening, Week-3 longevity guards & multi-module manual-cmd advisor [2m(4)[22m
     [33m[2m✓[22m[39m [S3] passes 30-consecutive-archive Week-3 longevity stress test with bounded context injection, deduplicated invariants, preserved contractTests, and read-only doctor bloat warning[33m 67942[2mms[22m[39m
     [33m[2m✓[22m[39m [S4] generates read-only copy-paste multi-module manual-cmd YAML snippets (Maven, Gradle, C#, C++) without touching config.yaml or false-triggering single-module repos[33m 2052[2mms[22m[39m

[2m Test Files [22m [1m[32m78 passed[39m[22m[90m (78)[39m
[2m      Tests [22m [1m[32m383 passed[39m[22m[2m | [22m[33m5 skipped[39m[90m (388)[39m
[2m   Start at [22m 20:10:17
[2m   Duration [22m 115.60s[2m (tests 99%, import 1%)[22m
```
- **Lint** (`npm run typecheck`): **PASS** (exit 0, 2899ms)
```text
> specrule@0.10.7 typecheck
> tsc --noEmit
```
- **Build** (`npm run build`): **PASS** (exit 0, 3772ms)
```text
> specrule@0.10.7 build
> tsc -p tsconfig.json
```

<!-- SPECRULE:REVIEW:START -->
### Two-Stage Review Record — 2026-12-23T12:12:45.574Z
- Workspace Fingerprint: `d0d13f77ea4f18c4`
- Artifacts Fingerprint: `c0f3c186eff644cc`
- Review Tier: `strict` (computed: `strict`, reviewer: `subagent`)
- Stage 1 Spec Compliance: PASS
- Stage 2 Code Quality: PASS
- Notes: 四模型圆桌v83全票4/4 GO；Helium独立盲审10项+复抽2项全部闭合，未改探针f3be8c4a53e0bad3由3/3 FAIL转3/3 PASS并晋升，78/78套件全绿，lint:size 0软警告，lint:cycles 0循环。
<!-- SPECRULE:REVIEW:END -->
