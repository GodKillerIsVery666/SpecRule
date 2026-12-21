# Verification Evidence: fix-v072-cross-model-hardening

<!-- Machine-parsed section: keep headings and PASS/FAIL labels in English -->
### Verification Run — 2026-12-21T09:51:23.258Z
- Spec Validation: PASS (0 issue(s))
- Workspace Fingerprint: `0a4af5bde2ef6e15`
- **Test** (`npm test`): **PASS** (exit 0, 188532ms)
```text
 [32m✓[39m tests/v067-hardening.test.ts [2m([22m[2m9 tests[22m[2m)[22m[33m 181093[2mms[22m[39m
   [32m✓[39m v0.6.7 hardening: probe trust, strict review floors, markdown fences, managed-block & session-start [2m(9)[22m
     [33m[2m✓[22m[39m [S1] blocks CLI --cmd bypass on native-runner probes, enforces non-TTY trust lock on compiled --cmd, and requires matching .probes/receipt.json[33m 39785[2mms[22m[39m
     [33m[2m✓[22m[39m [S2] closes all STRICT review bypasses (host reviewer, override-tier light, non-TTY override/degraded, tampered archive metadata) and audits --force[33m 55055[2mms[22m[39m
     [33m[2m✓[22m[39m [S3] ignores fake headings, scenarios, invariants, REMOVED sections, and specrule-forbid inside Markdown fenced code blocks while preserving body & line numbers and flagging unclosed fences[33m 6603[2mms[22m[39m
     [33m[2m✓[22m[39m [S5] session-start resolves root from Monorepo subdir & Junction cwd, reads live config on same-mtime edit, blocks block-scalar injection, and skips fenced fake invariants[33m 5213[2mms[22m[39m
     [33m[2m✓[22m[39m [S6] probe --promote refuses to clobber existing user tests, stays idempotent on identical content, and blocks symlinks[33m 3557[2mms[22m[39m
     [33m[2m✓[22m[39m [S7] blocks Chinese & English blocking --defer items while allowing negated phrases, and blocks archive --skip-specs when delta specs exist[33m 37484[2mms[22m[39m
     [33m[2m✓[22m[39m [S1] [S2] [S6] blind-probe regressions: blocks non-TTY probeCommand trust, polyglot .cpp + testCommand hijack, unresolvable Go --cmd, deleted probe source, non-TTY spec-gap/tampered degraded archive, deleted artifactsFingerprint, and dynamic import promote rewrite[33m 23047[2mms[22m[39m
     [33m[2m✓[22m[39m [S3] [S4] [S5] [S7] blind-probe regressions: prevents premature fence close, escaped-backtick forbid erasure, fenced contract retirement, symlink/4-space managed-block bypass, session-start YAML sequence/multiline flow, and obfuscated/negated defer & junction skip-specs[33m 10119[2mms[22m[39m

[2m Test Files [22m [1m[32m38 passed[39m[22m[90m (38)[39m
[2m      Tests [22m [1m[32m224 passed[39m[22m[90m (224)[39m
[2m   Start at [22m 17:48:11
[2m   Duration [22m 182.17s[2m (tests 99%)[22m
```
- **Lint** (`npm run typecheck`): **PASS** (exit 0, 4401ms)
```text
> specrule@0.7.1 typecheck
> tsc --noEmit
```
- **Build** (`npm run build`): **PASS** (exit 0, 5419ms)
```text
> specrule@0.7.1 build
> tsc -p tsconfig.json
```

### Adversarial Probe Receipt — 2026-12-21T10:01:25.854Z
- Code Fingerprint: `0a4af5bde2ef6e15` (unchanged before/after probe)
- Probe Hash: `97342e7257d4a784` | Cases: 4 | Assertions: 12 | Result: **FAIL** (exit 1, 8124ms)
- Files: specrule/changes/fix-v072-cross-model-hardening/.probes/__sr_probe_v072.test.ts
```text
[31m[2m⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯[3/4]⎯[22m[39m

[41m[1m FAIL [22m[49m specrule/changes/fix-v072-cross-model-hardening/.probes/__sr_probe_v072.test.ts[2m > [22mBlind adversarial probe: fix-v072-cross-model-hardening[2m > [22m[S6][S7][S8] prevents prefix-collision destruction of independent change chg-a-2 and protects unmerged detached HEAD slices
[31m[1mSpecRuleError[22m: WORKTREE_ACTIVE: Refusing to abandon "chg-a" while dirty or unmerged worktree(s) remain: slice "2" [unmerged] branch=specrule/chg-a-2 path=C:\Users\57580\AppData\Local\Temp\sr-probe-v072-UvzIbr-worktrees\chg-a-2. Clean/merge them via `specrule worktree remove chg-a --all-slices` or pass `specrule abandon chg-a --force` to record SHAs and discard.[39m
[36m [2m❯[22m abandonChange src/core/change-manager.ts:[2m436:11[22m[39m

[90m [2m❯[22m specrule/changes/fix-v072-cross-model-hardening/.probes/__sr_probe_v072.test.ts:[2m114:5[22m[39m

[31m[2m⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯[4/4]⎯[22m[39m


[2m Test Files [22m [1m[31m1 failed[39m[22m[90m (1)[39m
[2m      Tests [22m [1m[31m4 failed[39m[22m[90m (4)[39m
[2m   Start at [22m 18:01:19
[2m   Duration [22m 6.17s[2m (tests 69%, import 16%, transform 14%)[22m
```

### Adversarial Probe Receipt — 2026-12-21T10:07:11.679Z
- Code Fingerprint: `6e45a655e84b00a6` (unchanged before/after probe)
- Probe Hash: `97342e7257d4a784` | Cases: 4 | Assertions: 10 | Result: **FAIL** (exit 1, 10158ms)
- Files: specrule/changes/fix-v072-cross-model-hardening/.probes/__sr_probe_v072.test.ts
```text
[36m [2m❯[22m specrule/changes/fix-v072-cross-model-hardening/.probes/__sr_probe_v072.test.ts:[2m105:3[22m[39m
    [90m103|[39m   })[33m;[39m
    [90m104|[39m
    [90m105|[39m   it('[S6][S7][S8] prevents prefix-collision destruction of independen…
    [90m   |[39m   [31m^[39m
    [90m106|[39m     [35mconst[39m dir [33m=[39m [34mmakeRepo[39m([35mtrue[39m)[33m;[39m
    [90m107|[39m     [34mcreateChange[39m(dir[33m,[39m { id[33m:[39m [32m'chg-a'[39m[33m,[39m mode[33m:[39m [32m'quick'[39m[33m,[39m lang[33m:[39m [32m'zh-CN'[39m })[33m;[39m

[31m[2m⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯[1/1]⎯[22m[39m


[2m Test Files [22m [1m[31m1 failed[39m[22m[90m (1)[39m
[2m      Tests [22m [1m[31m1 failed[39m[22m[2m | [22m[1m[32m3 passed[39m[22m[90m (4)[39m
[2m   Start at [22m 18:07:02
[2m   Duration [22m 8.54s[2m (tests 93%, transform 4%, import 3%)[22m
```

### Adversarial Probe Receipt — 2026-12-21T10:09:24.027Z
- Code Fingerprint: `50b9f44ab694a789` (unchanged before/after probe)
- Probe Hash: `97342e7257d4a784` | Cases: 4 | Assertions: 10 | Result: **PASS** (exit 0, 9913ms)
- Files: specrule/changes/fix-v072-cross-model-hardening/.probes/__sr_probe_v072.test.ts
```text
[1m[30m[46m RUN [49m[39m[22m [36mv5.1.2 [39m[90mF:/ZcodeProject/SpecRule[39m

 [32m✓[39m specrule/changes/fix-v072-cross-model-hardening/.probes/__sr_probe_v072.test.ts [2m([22m[2m4 tests[22m[2m)[22m[33m 6573[2mms[22m[39m
   [32m✓[39m Blind adversarial probe: fix-v072-cross-model-hardening [2m(4)[22m
     [33m[2m✓[22m[39m [S2] blocks ESM missing-export spoofing on existing exports, template literals, and FAIL-prefixed SyntaxError[33m 672[2mms[22m[39m
     [33m[2m✓[22m[39m [S6][S7][S8] prevents prefix-collision destruction of independent change chg-a-2 and protects unmerged detached HEAD slices[33m 5887[2mms[22m[39m

[2m Test Files [22m [1m[32m1 passed[39m[22m[90m (1)[39m
[2m      Tests [22m [1m[32m4 passed[39m[22m[90m (4)[39m
[2m   Start at [22m 18:09:15
[2m   Duration [22m 8.25s[2m (tests 82%, import 9%, transform 8%)[22m
```

### Adversarial Probe Receipt — 2026-12-21T10:16:59.514Z
- Code Fingerprint: `09013ec799a48970` (unchanged before/after probe)
- Probe Hash: `97342e7257d4a784` | Cases: 4 | Assertions: 10 | Result: **PASS** (exit 0, 9480ms)
- Files: specrule/changes/fix-v072-cross-model-hardening/.probes/__sr_probe_v072.test.ts
```text
[1m[30m[46m RUN [49m[39m[22m [36mv5.1.2 [39m[90mF:/ZcodeProject/SpecRule[39m

 [32m✓[39m specrule/changes/fix-v072-cross-model-hardening/.probes/__sr_probe_v072.test.ts [2m([22m[2m4 tests[22m[2m)[22m[33m 7007[2mms[22m[39m
   [32m✓[39m Blind adversarial probe: fix-v072-cross-model-hardening [2m(4)[22m
     [33m[2m✓[22m[39m [S2] blocks ESM missing-export spoofing on existing exports, template literals, and FAIL-prefixed SyntaxError[33m 657[2mms[22m[39m
     [33m[2m✓[22m[39m [S6][S7][S8] prevents prefix-collision destruction of independent change chg-a-2 and protects unmerged detached HEAD slices[33m 6335[2mms[22m[39m

[2m Test Files [22m [1m[32m1 passed[39m[22m[90m (1)[39m
[2m      Tests [22m [1m[32m4 passed[39m[22m[90m (4)[39m
[2m   Start at [22m 18:16:51
[2m   Duration [22m 7.81s[2m (tests 92%, transform 4%, import 3%)[22m
```

<!-- Machine-parsed section: keep headings and PASS/FAIL labels in English -->
### Verification Run — 2026-12-21T10:24:31.631Z
- Spec Validation: PASS (0 issue(s))
- Workspace Fingerprint: `b9c909b99fac7977`
- **Test** (`npm test`): **PASS** (exit 0, 166573ms)
```text
 [32m✓[39m tests/v067-hardening.test.ts [2m([22m[2m9 tests[22m[2m)[22m[33m 161124[2mms[22m[39m
   [32m✓[39m v0.6.7 hardening: probe trust, strict review floors, markdown fences, managed-block & session-start [2m(9)[22m
     [33m[2m✓[22m[39m [S1] blocks CLI --cmd bypass on native-runner probes, enforces non-TTY trust lock on compiled --cmd, and requires matching .probes/receipt.json[33m 32608[2mms[22m[39m
     [33m[2m✓[22m[39m [S2] closes all STRICT review bypasses (host reviewer, override-tier light, non-TTY override/degraded, tampered archive metadata) and audits --force[33m 40117[2mms[22m[39m
     [33m[2m✓[22m[39m [S3] ignores fake headings, scenarios, invariants, REMOVED sections, and specrule-forbid inside Markdown fenced code blocks while preserving body & line numbers and flagging unclosed fences[33m 6064[2mms[22m[39m
     [33m[2m✓[22m[39m [S5] session-start resolves root from Monorepo subdir & Junction cwd, reads live config on same-mtime edit, blocks block-scalar injection, and skips fenced fake invariants[33m 5100[2mms[22m[39m
     [33m[2m✓[22m[39m [S6] probe --promote refuses to clobber existing user tests, stays idempotent on identical content, and blocks symlinks[33m 3879[2mms[22m[39m
     [33m[2m✓[22m[39m [S7] blocks Chinese & English blocking --defer items while allowing negated phrases, and blocks archive --skip-specs when delta specs exist[33m 35545[2mms[22m[39m
     [33m[2m✓[22m[39m [S1] [S2] [S6] blind-probe regressions: blocks non-TTY probeCommand trust, polyglot .cpp + testCommand hijack, unresolvable Go --cmd, deleted probe source, non-TTY spec-gap/tampered degraded archive, deleted artifactsFingerprint, and dynamic import promote rewrite[33m 26284[2mms[22m[39m
     [33m[2m✓[22m[39m [S3] [S4] [S5] [S7] blind-probe regressions: prevents premature fence close, escaped-backtick forbid erasure, fenced contract retirement, symlink/4-space managed-block bypass, session-start YAML sequence/multiline flow, and obfuscated/negated defer & junction skip-specs[33m 11392[2mms[22m[39m

[2m Test Files [22m [1m[32m39 passed[39m[22m[90m (39)[39m
[2m      Tests [22m [1m[32m228 passed[39m[22m[90m (228)[39m
[2m   Start at [22m 18:21:39
[2m   Duration [22m 162.24s[2m (tests 99%)[22m
```
- **Lint** (`npm run typecheck`): **PASS** (exit 0, 4376ms)
```text
> specrule@0.7.2 typecheck
> tsc --noEmit
```
- **Build** (`npm run build`): **PASS** (exit 0, 5561ms)
```text
> specrule@0.7.2 build
> tsc -p tsconfig.json
```

### Adversarial Probe Receipt — 2026-12-21T10:24:45.854Z
- Code Fingerprint: `b9c909b99fac7977` (unchanged before/after probe)
- Probe Hash: `97342e7257d4a784` | Cases: 4 | Assertions: 10 | Result: **PASS** (exit 0, 9070ms)
- Files: specrule/changes/fix-v072-cross-model-hardening/.probes/__sr_probe_v072.test.ts
```text
[1m[30m[46m RUN [49m[39m[22m [36mv5.1.2 [39m[90mF:/ZcodeProject/SpecRule[39m

 [32m✓[39m specrule/changes/fix-v072-cross-model-hardening/.probes/__sr_probe_v072.test.ts [2m([22m[2m4 tests[22m[2m)[22m[33m 6599[2mms[22m[39m
   [32m✓[39m Blind adversarial probe: fix-v072-cross-model-hardening [2m(4)[22m
     [33m[2m✓[22m[39m [S2] blocks ESM missing-export spoofing on existing exports, template literals, and FAIL-prefixed SyntaxError[33m 695[2mms[22m[39m
     [33m[2m✓[22m[39m [S6][S7][S8] prevents prefix-collision destruction of independent change chg-a-2 and protects unmerged detached HEAD slices[33m 5887[2mms[22m[39m

[2m Test Files [22m [1m[32m1 passed[39m[22m[90m (1)[39m
[2m      Tests [22m [1m[32m4 passed[39m[22m[90m (4)[39m
[2m   Start at [22m 18:24:38
[2m   Duration [22m 7.35s[2m (tests 93%, transform 4%, import 3%)[22m
```

<!-- SPECRULE:REVIEW:START -->
### Two-Stage Review Record — 2026-12-21T10:25:04.533Z
- Workspace Fingerprint: `b9c909b99fac7977`
- Artifacts Fingerprint: `b6c328720eb29645`
- Review Tier: `strict` (computed: `strict`, reviewer: `subagent`)
- Stage 1 Spec Compliance: PASS
- Stage 2 Code Quality: PASS
- Notes: 独立盲测审查员完成 143 项对抗向量与 4 用例正式盲探针（Probe Hash 97342e7257d4a784，由 4/4 FAIL 转 4/4 PASS）；[S1]-[S8] 8/8 场景可追溯，RED->GREEN 强断言守恒与 39/39 全量单测通过；已修复 ESM 缺导出识别及防伪造、高危安全/数据损毁 defer 阻断、纯 JDK AssertionError 同源计数与 Python 注释兼容，以及 abandon/worktree remove 前缀碰撞、detached HEAD、孤儿分支与重试 SHA 合并审计。
<!-- SPECRULE:REVIEW:END -->
