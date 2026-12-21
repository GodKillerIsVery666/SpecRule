# Verification Evidence: fix-v071-cross-model-hardening

<!-- Machine-parsed section: keep headings and PASS/FAIL labels in English -->
### Verification Run — 2026-12-21T08:00:13.747Z
- Spec Validation: PASS (0 issue(s))
- Workspace Fingerprint: `db30f3de22489b36`
- **Test** (`npm test`): **FAIL** (exit 1, 171599ms)
```text
[36m [2m❯[22m tests/v069-live-friction-and-macos.test.ts:[2m142:28[22m[39m
    [90m140|[39m       [32m'npx vitest run'[39m
    [90m141|[39m     )[33m;[39m
    [90m142|[39m     [34mexpect[39m(vitestSpec)[33m.[39mnot[33m.[39m[34mtoBeNull[39m()[33m;[39m
    [90m   |[39m                            [31m^[39m
    [90m143|[39m     [34mexpect[39m(vitestSpec[33m![39m[33m.[39margs)[33m.[39m[34mtoContain[39m([32m'tests/discount.test.ts'[39m)[33m;[39m
    [90m144|[39m

[31m[2m⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯[1/1]⎯[22m[39m


[2m Test Files [22m [1m[31m1 failed[39m[22m[2m | [22m[1m[32m36 passed[39m[22m[90m (37)[39m
[2m      Tests [22m [1m[31m1 failed[39m[22m[2m | [22m[1m[32m214 passed[39m[22m[90m (215)[39m
[2m   Start at [22m 15:57:19
[2m   Duration [22m 164.30s[2m (tests 99%)[22m
```
- **Lint** (`npm run typecheck`): **PASS** (exit 0, 4397ms)
```text
> specrule@0.7.0 typecheck
> tsc --noEmit
```
- **Build** (`npm run build`): **PASS** (exit 0, 5265ms)
```text
> specrule@0.7.0 build
> tsc -p tsconfig.json
```

<!-- Machine-parsed section: keep headings and PASS/FAIL labels in English -->
### Verification Run — 2026-12-21T08:04:20.511Z
- Spec Validation: PASS (0 issue(s))
- Workspace Fingerprint: `9edac7f2a1095f3a`
- **Test** (`npm test`): **PASS** (exit 0, 158948ms)
```text
 [32m✓[39m tests/v067-hardening.test.ts [2m([22m[2m9 tests[22m[2m)[22m[33m 152790[2mms[22m[39m
   [32m✓[39m v0.6.7 hardening: probe trust, strict review floors, markdown fences, managed-block & session-start [2m(9)[22m
     [33m[2m✓[22m[39m [S1] blocks CLI --cmd bypass on native-runner probes, enforces non-TTY trust lock on compiled --cmd, and requires matching .probes/receipt.json[33m 30737[2mms[22m[39m
     [33m[2m✓[22m[39m [S2] closes all STRICT review bypasses (host reviewer, override-tier light, non-TTY override/degraded, tampered archive metadata) and audits --force[33m 41442[2mms[22m[39m
     [33m[2m✓[22m[39m [S3] ignores fake headings, scenarios, invariants, REMOVED sections, and specrule-forbid inside Markdown fenced code blocks while preserving body & line numbers and flagging unclosed fences[33m 6464[2mms[22m[39m
     [33m[2m✓[22m[39m [S5] session-start resolves root from Monorepo subdir & Junction cwd, reads live config on same-mtime edit, blocks block-scalar injection, and skips fenced fake invariants[33m 4666[2mms[22m[39m
     [33m[2m✓[22m[39m [S6] probe --promote refuses to clobber existing user tests, stays idempotent on identical content, and blocks symlinks[33m 4037[2mms[22m[39m
     [33m[2m✓[22m[39m [S7] blocks Chinese & English blocking --defer items while allowing negated phrases, and blocks archive --skip-specs when delta specs exist[33m 25336[2mms[22m[39m
     [33m[2m✓[22m[39m [S1] [S2] [S6] blind-probe regressions: blocks non-TTY probeCommand trust, polyglot .cpp + testCommand hijack, unresolvable Go --cmd, deleted probe source, non-TTY spec-gap/tampered degraded archive, deleted artifactsFingerprint, and dynamic import promote rewrite[33m 27753[2mms[22m[39m
     [33m[2m✓[22m[39m [S3] [S4] [S5] [S7] blind-probe regressions: prevents premature fence close, escaped-backtick forbid erasure, fenced contract retirement, symlink/4-space managed-block bypass, session-start YAML sequence/multiline flow, and obfuscated/negated defer & junction skip-specs[33m 12221[2mms[22m[39m

[2m Test Files [22m [1m[32m37 passed[39m[22m[90m (37)[39m
[2m      Tests [22m [1m[32m215 passed[39m[22m[90m (215)[39m
[2m   Start at [22m 16:01:36
[2m   Duration [22m 153.47s[2m (tests 100%)[22m
```
- **Lint** (`npm run typecheck`): **PASS** (exit 0, 4560ms)
```text
> specrule@0.7.0 typecheck
> tsc --noEmit
```
- **Build** (`npm run build`): **PASS** (exit 0, 5485ms)
```text
> specrule@0.7.0 build
> tsc -p tsconfig.json
```

### Adversarial Probe Receipt — 2026-12-21T08:14:15.622Z
- Code Fingerprint: `9edac7f2a1095f3a` (unchanged before/after probe)
- Probe Hash: `e1229a7fc32030cb` | Cases: 4 | Assertions: 9 | Result: **FAIL** (exit 1, 10766ms)
- Files: specrule/changes/fix-v071-cross-model-hardening/.probes/__sr_probe_adversarial.test.ts
```text
[36m [2m❯[22m specrule/changes/fix-v071-cross-model-hardening/.probes/__sr_probe_adversarial.test.ts:[2m143:64[22m[39m
    [90m141|[39m       "#[test]\nfn t<'a, 'b>() {\n  let _y: &'a str = a; assert!(parse…
    [90m142|[39m     )[33m;[39m
    [90m143|[39m     [34mexpect[39m([34mcomputeDiffToTestAudit[39m(d1)[33m.[39maddedNegativeAssertions)[33m.[39m[34mtoBe[39m([34m0[39m)[33m;[39m
    [90m   |[39m                                                                [31m^[39m
    [90m144|[39m     [34mexpect[39m([34mcomputeDiffToTestAudit[39m(d2)[33m.[39maddedNegativeAssertions)[33m.[39m[34mtoBe[39m([34m2[39m)[33m;[39m
    [90m145|[39m     [34mexpect[39m([34mcomputeDiffToTestAudit[39m(d3)[33m.[39maddedNegativeAssertions)[33m.[39m[34mtoBe[39m([34m3[39m)[33m;[39m

[31m[2m⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯[4/4]⎯[22m[39m


[2m Test Files [22m [1m[31m1 failed[39m[22m[90m (1)[39m
[2m      Tests [22m [1m[31m4 failed[39m[22m[90m (4)[39m
[2m   Start at [22m 16:14:06
[2m   Duration [22m 9.01s[2m (tests 86%, import 8%, transform 6%)[22m
```

### Adversarial Probe Receipt — 2026-12-21T08:19:24.303Z
- Code Fingerprint: `cfb3bf18d9678089` (unchanged before/after probe)
- Probe Hash: `e1229a7fc32030cb` | Cases: 4 | Assertions: 9 | Result: **FAIL** (exit 1, 9385ms)
- Files: specrule/changes/fix-v071-cross-model-hardening/.probes/__sr_probe_adversarial.test.ts
```text
[36m [2m❯[22m specrule/changes/fix-v071-cross-model-hardening/.probes/__sr_probe_adversarial.test.ts:[2m93:105[22m[39m
    [90m 91|[39m     [34mlinkDir[39m(outsideEmpty[33m,[39m path[33m.[39m[34mjoin[39m(pkg2[33m,[39m [32m'node_modules'[39m))[33m;[39m
    [90m 92|[39m
    [90m 93|[39m     expect(parseTrustedBaseRedSpecialization(pkg1, 'npx vitest run tes…
    [90m   |[39m                                                                                                         [31m^[39m
    [90m 94|[39m     expect(parseTrustedBaseRedSpecialization(pkg2, 'npx vitest run tes…
    [90m 95|[39m   })[33m;[39m

[31m[2m⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯[1/1]⎯[22m[39m


[2m Test Files [22m [1m[31m1 failed[39m[22m[90m (1)[39m
[2m      Tests [22m [1m[31m1 failed[39m[22m[2m | [22m[1m[32m3 passed[39m[22m[90m (4)[39m
[2m   Start at [22m 16:19:16
[2m   Duration [22m 7.84s[2m (tests 93%, transform 4%, import 4%)[22m
```

### Adversarial Probe Receipt — 2026-12-21T08:21:49.251Z
- Code Fingerprint: `02bf3ded1af771fc` (unchanged before/after probe)
- Probe Hash: `e1229a7fc32030cb` | Cases: 4 | Assertions: 9 | Result: **PASS** (exit 0, 8848ms)
- Files: specrule/changes/fix-v071-cross-model-hardening/.probes/__sr_probe_adversarial.test.ts
```text
[1m[30m[46m RUN [49m[39m[22m [36mv5.1.2 [39m[90mF:/ZcodeProject/SpecRule[39m

 [32m✓[39m specrule/changes/fix-v071-cross-model-hardening/.probes/__sr_probe_adversarial.test.ts [2m([22m[2m4 tests[22m[2m)[22m[33m 7034[2mms[22m[39m
   [32m✓[39m v0.7.1 Blind Adversarial Probe [2m(4)[22m
     [33m[2m✓[22m[39m [S1] [S2] blocks English prose & template-string false positives and catches TS generic/return-type & soft-strict auth escalation[33m 3785[2mms[22m[39m
     [33m[2m✓[22m[39m [S4] fails closed on dangling vitest symlink or out-of-repo node_modules symlink instead of falling through to repo root[33m 585[2mms[22m[39m
     [33m[2m✓[22m[39m [S6] fails closed when subpackage has symlink specrule/ or non-git parent has forged .git file[33m 417[2mms[22m[39m
     [33m[2m✓[22m[39m [S7] excludes negated/non-assertion Rust patterns and counts multiline rustfmt & multi-lifetime negative assertions[33m 2245[2mms[22m[39m

[2m Test Files [22m [1m[32m1 passed[39m[22m[90m (1)[39m
[2m      Tests [22m [1m[32m4 passed[39m[22m[90m (4)[39m
[2m   Start at [22m 16:21:41
[2m   Duration [22m 7.62s[2m (tests 95%, transform 3%, import 2%)[22m
```

### Adversarial Probe Receipt — 2026-12-21T08:23:02.857Z
- Code Fingerprint: `1ba21c784802d87a` (unchanged before/after probe)
- Probe Hash: `e1229a7fc32030cb` | Cases: 4 | Assertions: 9 | Result: **PASS** (exit 0, 9227ms)
- Files: specrule/changes/fix-v071-cross-model-hardening/.probes/__sr_probe_adversarial.test.ts
```text
[1m[30m[46m RUN [49m[39m[22m [36mv5.1.2 [39m[90mF:/ZcodeProject/SpecRule[39m

 [32m✓[39m specrule/changes/fix-v071-cross-model-hardening/.probes/__sr_probe_adversarial.test.ts [2m([22m[2m4 tests[22m[2m)[22m[33m 7799[2mms[22m[39m
   [32m✓[39m v0.7.1 Blind Adversarial Probe [2m(4)[22m
     [33m[2m✓[22m[39m [S1] [S2] blocks English prose & template-string false positives and catches TS generic/return-type & soft-strict auth escalation[33m 3818[2mms[22m[39m
     [33m[2m✓[22m[39m [S4] fails closed on dangling vitest symlink or out-of-repo node_modules symlink instead of falling through to repo root[33m 714[2mms[22m[39m
     [33m[2m✓[22m[39m [S6] fails closed when subpackage has symlink specrule/ or non-git parent has forged .git file[33m 476[2mms[22m[39m
     [33m[2m✓[22m[39m [S7] excludes negated/non-assertion Rust patterns and counts multiline rustfmt & multi-lifetime negative assertions[33m 2789[2mms[22m[39m

[2m Test Files [22m [1m[32m1 passed[39m[22m[90m (1)[39m
[2m      Tests [22m [1m[32m4 passed[39m[22m[90m (4)[39m
[2m   Start at [22m 16:22:54
[2m   Duration [22m 8.13s[2m (tests 98%, import 1%, transform 1%)[22m
```

<!-- Machine-parsed section: keep headings and PASS/FAIL labels in English -->
### Verification Run — 2026-12-21T08:26:10.955Z
- Spec Validation: PASS (0 issue(s))
- Workspace Fingerprint: `1ba21c784802d87a`
- **Test** (`npm test`): **PASS** (exit 0, 180342ms)
```text
 [32m✓[39m tests/v067-hardening.test.ts [2m([22m[2m9 tests[22m[2m)[22m[33m 172714[2mms[22m[39m
   [32m✓[39m v0.6.7 hardening: probe trust, strict review floors, markdown fences, managed-block & session-start [2m(9)[22m
     [33m[2m✓[22m[39m [S1] blocks CLI --cmd bypass on native-runner probes, enforces non-TTY trust lock on compiled --cmd, and requires matching .probes/receipt.json[33m 41380[2mms[22m[39m
     [33m[2m✓[22m[39m [S2] closes all STRICT review bypasses (host reviewer, override-tier light, non-TTY override/degraded, tampered archive metadata) and audits --force[33m 48410[2mms[22m[39m
     [33m[2m✓[22m[39m [S3] ignores fake headings, scenarios, invariants, REMOVED sections, and specrule-forbid inside Markdown fenced code blocks while preserving body & line numbers and flagging unclosed fences[33m 8024[2mms[22m[39m
     [33m[2m✓[22m[39m [S5] session-start resolves root from Monorepo subdir & Junction cwd, reads live config on same-mtime edit, blocks block-scalar injection, and skips fenced fake invariants[33m 5598[2mms[22m[39m
     [33m[2m✓[22m[39m [S6] probe --promote refuses to clobber existing user tests, stays idempotent on identical content, and blocks symlinks[33m 4190[2mms[22m[39m
     [33m[2m✓[22m[39m [S7] blocks Chinese & English blocking --defer items while allowing negated phrases, and blocks archive --skip-specs when delta specs exist[33m 30257[2mms[22m[39m
     [33m[2m✓[22m[39m [S1] [S2] [S6] blind-probe regressions: blocks non-TTY probeCommand trust, polyglot .cpp + testCommand hijack, unresolvable Go --cmd, deleted probe source, non-TTY spec-gap/tampered degraded archive, deleted artifactsFingerprint, and dynamic import promote rewrite[33m 25618[2mms[22m[39m
     [33m[2m✓[22m[39m [S3] [S4] [S5] [S7] blind-probe regressions: prevents premature fence close, escaped-backtick forbid erasure, fenced contract retirement, symlink/4-space managed-block bypass, session-start YAML sequence/multiline flow, and obfuscated/negated defer & junction skip-specs[33m 9104[2mms[22m[39m

[2m Test Files [22m [1m[32m37 passed[39m[22m[90m (37)[39m
[2m      Tests [22m [1m[32m216 passed[39m[22m[90m (216)[39m
[2m   Start at [22m 16:23:09
[2m   Duration [22m 174.04s[2m (tests 99%)[22m
```
- **Lint** (`npm run typecheck`): **PASS** (exit 0, 3198ms)
```text
> specrule@0.7.1 typecheck
> tsc --noEmit
```
- **Build** (`npm run build`): **PASS** (exit 0, 3949ms)
```text
> specrule@0.7.1 build
> tsc -p tsconfig.json
```

<!-- SPECRULE:REVIEW:START -->
### Two-Stage Review Record — 2026-12-21T08:26:26.940Z
- Workspace Fingerprint: `1ba21c784802d87a`
- Artifacts Fingerprint: `2266e3389381053f`
- Review Tier: `strict` (computed: `standard`, reviewer: `subagent`)
- Stage 1 Spec Compliance: PASS
- Stage 2 Code Quality: PASS
- Notes: 独立盲测审查完成：93组真实攻击向量全部防住（含模板字符串假声明、英文文案误报、TS多行泛型/Java/Go鉴权声明、悬空软链与仓外node_modules fail-closed、伪造.git与软链specrule拦截、Rust双生命周期与rustfmt多行折行），官方盲探针4用例9断言PASS，全量37文件216测试绿，导出覆盖3/3，场景追溯7/7
<!-- SPECRULE:REVIEW:END -->
