# Verification Evidence: v0114-safe-update-npm-readme

### Adversarial Probe Receipt — 2026-12-24T01:50:11.809Z
- Code Fingerprint: `05b909d513f7cee6` (unchanged before/after probe)
- Probe Hash: `8bd56573e596dc36` | Cases: 3 | Assertions: 9 | Result: **FAIL** (exit 1, 5089ms)
- Files: specrule/changes/v0114-safe-update-npm-readme/.probes/__sr_probe_v0114_blind_audit.test.ts
```text
    [90m 69|[39m     [35mreturn[39m { action[33m:[39m [32m'create'[39m[33m,[39m desiredHash }[33m;[39m
    [90m 70|[39m   }
    [90m 71|[39m   [35mconst[39m currentContent [33m=[39m fs[33m.[39m[34mreadFileSync[39m(absFile[33m,[39m [32m'utf8'[39m)[33m;[39m
    [90m   |[39m                             [31m^[39m
    [90m 72|[39m   [35mconst[39m currentHash [33m=[39m [34mhashSkillContent[39m(currentContent)[33m;[39m
    [90m 73|[39m   [35mif[39m (currentHash [33m===[39m desiredHash) {
[90m [2m❯[22m specrule/changes/v0114-safe-update-npm-readme/.probes/__sr_probe_v0114_blind_audit.test.ts:[2m94:7[22m[39m

[31m[2m⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯[3/3]⎯[22m[39m


[2m Test Files [22m [1m[31m1 failed[39m[22m[90m (1)[39m
[2m      Tests [22m [1m[31m3 failed[39m[22m[90m (3)[39m
[2m   Start at [22m 09:50:07
[2m   Duration [22m 3.84s[2m (tests 93%, import 4%, transform 3%)[22m
```

### Adversarial Probe Receipt — 2026-12-24T01:52:51.965Z
- Code Fingerprint: `28f9f15349eff966` (unchanged before/after probe)
- Probe Hash: `8bd56573e596dc36` | Cases: 3 | Assertions: 9 | Result: **PASS** (exit 0, 7354ms)
- Files: specrule/changes/v0114-safe-update-npm-readme/.probes/__sr_probe_v0114_blind_audit.test.ts
```text
[1m[30m[46m RUN [49m[39m[22m [36mv5.1.2 [39m[90mF:/ZcodeProject/SpecRule[39m

 [32m✓[39m specrule/changes/v0114-safe-update-npm-readme/.probes/__sr_probe_v0114_blind_audit.test.ts [2m([22m[2m3 tests[22m[2m)[22m[33m 5661[2mms[22m[39m
   [32m✓[39m v0.11.4 blind adversarial probe (Helium independent audit) [2m(3)[22m
     [33m[2m✓[22m[39m [S1][Invariant] writes protocol.json once on multi-tool update, preserves user edits on --symlink and tool removal, and keeps baseline hashes[33m 2865[2mms[22m[39m
     [33m[2m✓[22m[39m [S2][Invariant] fails closed on non-skill symlink escapes during --dry-run and never mutates config.yaml on failed update[33m 1452[2mms[22m[39m
     [33m[2m✓[22m[39m [S1][S2] handles directory replacing SKILL.md without EISDIR crash and rejects blank --tools[33m 1341[2mms[22m[39m

[2m Test Files [22m [1m[32m1 passed[39m[22m[90m (1)[39m
[2m      Tests [22m [1m[32m3 passed[39m[22m[90m (3)[39m
[2m   Start at [22m 09:52:45
[2m   Duration [22m 6.05s[2m (tests 97%, transform 2%, import 2%)[22m
```

### Adversarial Probe Receipt — 2026-12-24T01:53:17.242Z
- Code Fingerprint: `f665239d1e7a2972` (unchanged before/after probe)
- Probe Hash: `8bd56573e596dc36` | Cases: 3 | Assertions: 9 | Result: **PASS** (exit 0, 7461ms)
- Files: specrule/changes/v0114-safe-update-npm-readme/.probes/__sr_probe_v0114_blind_audit.test.ts
```text
[1m[30m[46m RUN [49m[39m[22m [36mv5.1.2 [39m[90mF:/ZcodeProject/SpecRule[39m

 [32m✓[39m specrule/changes/v0114-safe-update-npm-readme/.probes/__sr_probe_v0114_blind_audit.test.ts [2m([22m[2m3 tests[22m[2m)[22m[33m 5943[2mms[22m[39m
   [32m✓[39m v0.11.4 blind adversarial probe (Helium independent audit) [2m(3)[22m
     [33m[2m✓[22m[39m [S1][Invariant] writes protocol.json once on multi-tool update, preserves user edits on --symlink and tool removal, and keeps baseline hashes[33m 3002[2mms[22m[39m
     [33m[2m✓[22m[39m [S2][Invariant] fails closed on non-skill symlink escapes during --dry-run and never mutates config.yaml on failed update[33m 1436[2mms[22m[39m
     [33m[2m✓[22m[39m [S1][S2] handles directory replacing SKILL.md without EISDIR crash and rejects blank --tools[33m 1504[2mms[22m[39m

[2m Test Files [22m [1m[32m1 passed[39m[22m[90m (1)[39m
[2m      Tests [22m [1m[32m3 passed[39m[22m[90m (3)[39m
[2m   Start at [22m 09:53:10
[2m   Duration [22m 6.22s[2m (tests 99%, import 1%)[22m
```

### Adversarial Probe Receipt — 2026-12-24T01:55:40.515Z
- Code Fingerprint: `2d084403fbe9798c` (unchanged before/after probe)
- Probe Hash: `8bd56573e596dc36` | Cases: 3 | Assertions: 9 | Result: **PASS** (exit 0, 8405ms)
- Files: specrule/changes/v0114-safe-update-npm-readme/.probes/__sr_probe_v0114_blind_audit.test.ts
```text
[1m[30m[46m RUN [49m[39m[22m [36mv5.1.2 [39m[90mF:/ZcodeProject/SpecRule[39m

 [32m✓[39m specrule/changes/v0114-safe-update-npm-readme/.probes/__sr_probe_v0114_blind_audit.test.ts [2m([22m[2m3 tests[22m[2m)[22m[33m 6496[2mms[22m[39m
   [32m✓[39m v0.11.4 blind adversarial probe (Helium independent audit) [2m(3)[22m
     [33m[2m✓[22m[39m [S1][Invariant] writes protocol.json once on multi-tool update, preserves user edits on --symlink and tool removal, and keeps baseline hashes[33m 3183[2mms[22m[39m
     [33m[2m✓[22m[39m [S2][Invariant] fails closed on non-skill symlink escapes during --dry-run and never mutates config.yaml on failed update[33m 1586[2mms[22m[39m
     [33m[2m✓[22m[39m [S1][S2] handles directory replacing SKILL.md without EISDIR crash and rejects blank --tools[33m 1723[2mms[22m[39m

[2m Test Files [22m [1m[32m1 passed[39m[22m[90m (1)[39m
[2m      Tests [22m [1m[32m3 passed[39m[22m[90m (3)[39m
[2m   Start at [22m 09:55:33
[2m   Duration [22m 6.81s[2m (tests 99%, import 1%)[22m
```

<!-- Machine-parsed section: keep headings and PASS/FAIL labels in English -->
### Verification Run — 2026-12-24T01:58:59.068Z
- Spec Validation: PASS (0 issue(s))
- Workspace Fingerprint: `2d084403fbe9798c`
- **Test** (`npm test`): **FAIL** (exit 1, 185082ms)
```text
[36m [2m❯[22m tests/v0106-npm-gui-sandbox-slim.test.ts:[2m71:24[22m[39m
    [90m 69|[39m     // Negative check: README.md must NOT prematurely claim `npm insta…
    [90m 70|[39m     const readme = fs.readFileSync(path.join(repoRoot, 'README.md'), '…
    [90m 71|[39m     [34mexpect[39m(readme)[33m.[39mnot[33m.[39m[34mtoMatch[39m([36m/npm install -g specrule(?:\s|$)/[39m)[33m;[39m
    [90m   |[39m                        [31m^[39m
    [90m 72|[39m   })[33m;[39m
    [90m 73|[39m

[31m[2m⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯[1/1]⎯[22m[39m


[2m Test Files [22m [1m[31m1 failed[39m[22m[2m | [22m[1m[32m82 passed[39m[22m[90m (83)[39m
[2m      Tests [22m [1m[31m1 failed[39m[22m[2m | [22m[1m[32m396 passed[39m[22m[2m | [22m[33m5 skipped[39m[90m (402)[39m
[2m   Start at [22m 09:55:49
[2m   Duration [22m 176.95s[2m (tests 99%, import 1%)[22m
```
- **Lint** (`npm run typecheck`): **PASS** (exit 0, 5978ms)
```text
> specrule@0.11.4 typecheck
> tsc --noEmit
```
- **Build** (`npm run build`): **PASS** (exit 0, 6671ms)
```text
> specrule@0.11.4 build
> tsc -p tsconfig.json
```

### Adversarial Probe Receipt — 2026-12-24T01:59:37.791Z
- Code Fingerprint: `152532b57786d053` (unchanged before/after probe)
- Probe Hash: `8bd56573e596dc36` | Cases: 3 | Assertions: 9 | Result: **PASS** (exit 0, 8796ms)
- Files: specrule/changes/v0114-safe-update-npm-readme/.probes/__sr_probe_v0114_blind_audit.test.ts
```text
[1m[30m[46m RUN [49m[39m[22m [36mv5.1.2 [39m[90mF:/ZcodeProject/SpecRule[39m

 [32m✓[39m specrule/changes/v0114-safe-update-npm-readme/.probes/__sr_probe_v0114_blind_audit.test.ts [2m([22m[2m3 tests[22m[2m)[22m[33m 6806[2mms[22m[39m
   [32m✓[39m v0.11.4 blind adversarial probe (Helium independent audit) [2m(3)[22m
     [33m[2m✓[22m[39m [S1][Invariant] writes protocol.json once on multi-tool update, preserves user edits on --symlink and tool removal, and keeps baseline hashes[33m 3359[2mms[22m[39m
     [33m[2m✓[22m[39m [S2][Invariant] fails closed on non-skill symlink escapes during --dry-run and never mutates config.yaml on failed update[33m 1669[2mms[22m[39m
     [33m[2m✓[22m[39m [S1][S2] handles directory replacing SKILL.md without EISDIR crash and rejects blank --tools[33m 1774[2mms[22m[39m

[2m Test Files [22m [1m[32m1 passed[39m[22m[90m (1)[39m
[2m      Tests [22m [1m[32m3 passed[39m[22m[90m (3)[39m
[2m   Start at [22m 09:59:30
[2m   Duration [22m 7.13s[2m (tests 99%, import 1%)[22m
```

<!-- Machine-parsed section: keep headings and PASS/FAIL labels in English -->
### Verification Run — 2026-12-24T02:02:47.824Z
- Spec Validation: PASS (0 issue(s))
- Workspace Fingerprint: `152532b57786d053`
- **Test** (`npm test`): **PASS** (exit 0, 178628ms)
```text
     [33m[2m✓[22m[39m [S3] emits delta-only MODIFIED spec template when living spec exists and ADDED when absent (en & zh-CN)[33m 802[2mms[22m[39m
     [33m[2m✓[22m[39m [S4] invalidates reuse & blocks live when living-spec guardrails change, surfaces proactive [Active Guardrails] radar, and emits Rust #[test] probe hint[33m 3901[2mms[22m[39m
 [32m✓[39m tests/verify-and-diff.test.ts [2m([22m[2m6 tests[22m[2m)[22m[33m 22415[2mms[22m[39m
   [32m✓[39m diff preview, content-tree fingerprinting & deterministic verifier [2m(6)[22m
     [33m[2m✓[22m[39m executes verification commands, rejects zero-command runs, and enforces streaming hang detection + CPU liveness + maxTimeoutMs[33m 16734[2mms[22m[39m
     [33m[2m✓[22m[39m content-tree fingerprint survives git add, git commit, and tasks.md checkoff, yet catches Chinese filename, spec, config, and non-Git edits[33m 5307[2mms[22m[39m
 [32m✓[39m tests/v0105-legacy-syntax-longevity.test.ts [2m([22m[2m4 tests[22m[2m)[22m[33m 99787[2mms[22m[39m
   [32m✓[39m v0.10.5 legacy syntax hardening, Week-3 longevity guards & multi-module manual-cmd advisor [2m(4)[22m
     [33m[2m✓[22m[39m [S3] passes 30-consecutive-archive Week-3 longevity stress test with bounded context injection, deduplicated invariants, preserved contractTests, and read-only doctor bloat warning[33m 96298[2mms[22m[39m
     [33m[2m✓[22m[39m [S4] generates read-only copy-paste multi-module manual-cmd YAML snippets (Maven, Gradle, C#, C++) without touching config.yaml or false-triggering single-module repos[33m 3460[2mms[22m[39m

[2m Test Files [22m [1m[32m83 passed[39m[22m[90m (83)[39m
[2m      Tests [22m [1m[32m397 passed[39m[22m[2m | [22m[33m5 skipped[39m[90m (402)[39m
[2m   Start at [22m 09:59:47
[2m   Duration [22m 170.06s[2m (tests 99%, import 1%)[22m
```
- **Lint** (`npm run typecheck`): **PASS** (exit 0, 4523ms)
```text
> specrule@0.11.4 typecheck
> tsc --noEmit
```
- **Build** (`npm run build`): **PASS** (exit 0, 6052ms)
```text
> specrule@0.11.4 build
> tsc -p tsconfig.json
```

<!-- SPECRULE:REVIEW:START -->
### Two-Stage Review Record — 2026-12-24T02:05:21.114Z
- Workspace Fingerprint: `152532b57786d053`
- Artifacts Fingerprint: `e6204eadeccf8714`
- Review Tier: `standard` (computed: `standard`, reviewer: `host`)
- Stage 1 Spec Compliance: PASS
- Stage 2 Code Quality: PASS
- Notes: 四模型终审圆桌v89全票4/4 GO；氦盲审15项+复抽2项P1全部闭合，未改探针8bd56573由3/3 FAIL转3/3 PASS并晋升，83/83全绿，0软警告，0循环依赖。
<!-- SPECRULE:REVIEW:END -->
