# Verification Evidence: fix-v074-cross-model-hardening

<!-- Machine-parsed section: keep headings and PASS/FAIL labels in English -->
### Verification Run — 2026-12-22T01:13:32.400Z
- Spec Validation: PASS (0 issue(s))
- Workspace Fingerprint: `d3652c62e78d175e`
- **Test** (`npm test`): **PASS** (exit 0, 192386ms)
```text
 [32m✓[39m tests/v067-hardening.test.ts [2m([22m[2m9 tests[22m[2m)[22m[33m 185225[2mms[22m[39m
   [32m✓[39m v0.6.7 hardening: probe trust, strict review floors, markdown fences, managed-block & session-start [2m(9)[22m
     [33m[2m✓[22m[39m [S1] blocks CLI --cmd bypass on native-runner probes, enforces non-TTY trust lock on compiled --cmd, and requires matching .probes/receipt.json[33m 35078[2mms[22m[39m
     [33m[2m✓[22m[39m [S2] closes all STRICT review bypasses (host reviewer, override-tier light, non-TTY override/degraded, tampered archive metadata) and audits --force[33m 45051[2mms[22m[39m
     [33m[2m✓[22m[39m [S3] ignores fake headings, scenarios, invariants, REMOVED sections, and specrule-forbid inside Markdown fenced code blocks while preserving body & line numbers and flagging unclosed fences[33m 6442[2mms[22m[39m
     [33m[2m✓[22m[39m [S5] session-start resolves root from Monorepo subdir & Junction cwd, reads live config on same-mtime edit, blocks block-scalar injection, and skips fenced fake invariants[33m 5998[2mms[22m[39m
     [33m[2m✓[22m[39m [S6] probe --promote refuses to clobber existing user tests, stays idempotent on identical content, and blocks symlinks[33m 4270[2mms[22m[39m
     [33m[2m✓[22m[39m [S7] blocks Chinese & English blocking --defer items while allowing negated phrases, and blocks archive --skip-specs when delta specs exist[33m 45408[2mms[22m[39m
     [33m[2m✓[22m[39m [S1] [S2] [S6] blind-probe regressions: blocks non-TTY probeCommand trust, polyglot .cpp + testCommand hijack, unresolvable Go --cmd, deleted probe source, non-TTY spec-gap/tampered degraded archive, deleted artifactsFingerprint, and dynamic import promote rewrite[33m 31691[2mms[22m[39m
     [33m[2m✓[22m[39m [S3] [S4] [S5] [S7] blind-probe regressions: prevents premature fence close, escaped-backtick forbid erasure, fenced contract retirement, symlink/4-space managed-block bypass, session-start YAML sequence/multiline flow, and obfuscated/negated defer & junction skip-specs[33m 11127[2mms[22m[39m

[2m Test Files [22m [1m[32m42 passed[39m[22m[90m (42)[39m
[2m      Tests [22m [1m[32m247 passed[39m[22m[90m (247)[39m
[2m   Start at [22m 09:10:16
[2m   Duration [22m 186.00s[2m (tests 100%)[22m
```
- **Lint** (`npm run typecheck`): **PASS** (exit 0, 4364ms)
```text
> specrule@0.7.3 typecheck
> tsc --noEmit
```
- **Build** (`npm run build`): **PASS** (exit 0, 5262ms)
```text
> specrule@0.7.3 build
> tsc -p tsconfig.json
```

### Adversarial Probe Receipt — 2026-12-22T01:25:07.458Z
- Code Fingerprint: `d3652c62e78d175e` (unchanged before/after probe)
- Probe Hash: `f95114bd27b4d6b0` | Cases: 4 | Assertions: 10 | Result: **FAIL** (exit 1, 6620ms)
- Files: specrule/changes/fix-v074-cross-model-hardening/.probes/__sr_probe_v074.test.ts
```text
[36m [2m❯[22m specrule/changes/fix-v074-cross-model-hardening/.probes/__sr_probe_v074.test.ts:[2m112:52[22m[39m
    [90m110|[39m           encoding[33m:[39m [32m'utf8'[39m
    [90m111|[39m         })[33m.[39mstatus[33m;[39m
    [90m112|[39m       [34mexpect[39m([34mrunCmd[39m([32m'echo hi >| docs/plans/x.md'[39m))[33m.[39m[34mtoBe[39m([34m2[39m)[33m;[39m
    [90m   |[39m                                                    [31m^[39m
    [90m113|[39m       expect(runCmd(`node -e "fs.writeFileSync('docs/plans/x.md','x')"…
    [90m114|[39m       expect(runCmd('powershell -Command "Set-Content docs/plans/x.md …

[31m[2m⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯[4/4]⎯[22m[39m


[2m Test Files [22m [1m[31m1 failed[39m[22m[90m (1)[39m
[2m      Tests [22m [1m[31m4 failed[39m[22m[90m (4)[39m
[2m   Start at [22m 09:25:01
[2m   Duration [22m 5.24s[2m (tests 69%, import 17%, transform 14%)[22m
```

### Adversarial Probe Receipt — 2026-12-22T01:31:31.540Z
- Code Fingerprint: `11a6b7f7173cf346` (unchanged before/after probe)
- Probe Hash: `f95114bd27b4d6b0` | Cases: 4 | Assertions: 10 | Result: **PASS** (exit 0, 6998ms)
- Files: specrule/changes/fix-v074-cross-model-hardening/.probes/__sr_probe_v074.test.ts
```text
[1m[30m[46m RUN [49m[39m[22m [36mv5.1.2 [39m[90mF:/ZcodeProject/SpecRule[39m

 [32m✓[39m specrule/changes/fix-v074-cross-model-hardening/.probes/__sr_probe_v074.test.ts [2m([22m[2m4 tests[22m[2m)[22m[33m 4041[2mms[22m[39m
   [32m✓[39m V074 blind adversarial probe [2m(4)[22m
     [33m[2m✓[22m[39m [S3] rejects Python global tuple-unpack rebinding and outer mutable container mutation[33m 1144[2mms[22m[39m
     [33m[2m✓[22m[39m [S4] blocks post-review assertion neutering under pre-review waiver and avoids skip-string FP[33m 2368[2mms[22m[39m
     [33m[2m✓[22m[39m [S5] blocks clobber redirect, inline script write, powershell wrapper and allows quoted gt[33m 417[2mms[22m[39m

[2m Test Files [22m [1m[32m1 passed[39m[22m[90m (1)[39m
[2m      Tests [22m [1m[32m4 passed[39m[22m[90m (4)[39m
[2m   Start at [22m 09:31:26
[2m   Duration [22m 5.00s[2m (tests 85%, transform 9%, import 6%)[22m
```

<!-- Machine-parsed section: keep headings and PASS/FAIL labels in English -->
### Verification Run — 2026-12-22T01:35:55.393Z
- Spec Validation: PASS (0 issue(s))
- Workspace Fingerprint: `97b00bdad32a3b61`
- **Test** (`npm test`): **PASS** (exit 0, 206971ms)
```text
 [32m✓[39m tests/v067-hardening.test.ts [2m([22m[2m9 tests[22m[2m)[22m[33m 197914[2mms[22m[39m
   [32m✓[39m v0.6.7 hardening: probe trust, strict review floors, markdown fences, managed-block & session-start [2m(9)[22m
     [33m[2m✓[22m[39m [S1] blocks CLI --cmd bypass on native-runner probes, enforces non-TTY trust lock on compiled --cmd, and requires matching .probes/receipt.json[33m 35474[2mms[22m[39m
     [33m[2m✓[22m[39m [S2] closes all STRICT review bypasses (host reviewer, override-tier light, non-TTY override/degraded, tampered archive metadata) and audits --force[33m 49524[2mms[22m[39m
     [33m[2m✓[22m[39m [S3] ignores fake headings, scenarios, invariants, REMOVED sections, and specrule-forbid inside Markdown fenced code blocks while preserving body & line numbers and flagging unclosed fences[33m 7032[2mms[22m[39m
     [33m[2m✓[22m[39m [S5] session-start resolves root from Monorepo subdir & Junction cwd, reads live config on same-mtime edit, blocks block-scalar injection, and skips fenced fake invariants[33m 6699[2mms[22m[39m
     [33m[2m✓[22m[39m [S6] probe --promote refuses to clobber existing user tests, stays idempotent on identical content, and blocks symlinks[33m 5672[2mms[22m[39m
     [33m[2m✓[22m[39m [S7] blocks Chinese & English blocking --defer items while allowing negated phrases, and blocks archive --skip-specs when delta specs exist[33m 46950[2mms[22m[39m
     [33m[2m✓[22m[39m [S1] [S2] [S6] blind-probe regressions: blocks non-TTY probeCommand trust, polyglot .cpp + testCommand hijack, unresolvable Go --cmd, deleted probe source, non-TTY spec-gap/tampered degraded archive, deleted artifactsFingerprint, and dynamic import promote rewrite[33m 34122[2mms[22m[39m
     [33m[2m✓[22m[39m [S3] [S4] [S5] [S7] blind-probe regressions: prevents premature fence close, escaped-backtick forbid erasure, fenced contract retirement, symlink/4-space managed-block bypass, session-start YAML sequence/multiline flow, and obfuscated/negated defer & junction skip-specs[33m 12231[2mms[22m[39m

[2m Test Files [22m [1m[32m43 passed[39m[22m[90m (43)[39m
[2m      Tests [22m [1m[32m252 passed[39m[22m[90m (252)[39m
[2m   Start at [22m 09:32:25
[2m   Duration [22m 199.07s[2m (tests 99%)[22m
```
- **Lint** (`npm run typecheck`): **PASS** (exit 0, 4761ms)
```text
> specrule@0.7.4 typecheck
> tsc --noEmit
```
- **Build** (`npm run build`): **PASS** (exit 0, 5830ms)
```text
> specrule@0.7.4 build
> tsc -p tsconfig.json
```

### Adversarial Probe Receipt — 2026-12-22T01:36:07.154Z
- Code Fingerprint: `97b00bdad32a3b61` (unchanged before/after probe)
- Probe Hash: `f95114bd27b4d6b0` | Cases: 4 | Assertions: 10 | Result: **PASS** (exit 0, 5794ms)
- Files: specrule/changes/fix-v074-cross-model-hardening/.probes/__sr_probe_v074.test.ts
```text
[1m[30m[46m RUN [49m[39m[22m [36mv5.1.2 [39m[90mF:/ZcodeProject/SpecRule[39m

 [32m✓[39m specrule/changes/fix-v074-cross-model-hardening/.probes/__sr_probe_v074.test.ts [2m([22m[2m4 tests[22m[2m)[22m[33m 3608[2mms[22m[39m
   [32m✓[39m V074 blind adversarial probe [2m(4)[22m
     [33m[2m✓[22m[39m [S3] rejects Python global tuple-unpack rebinding and outer mutable container mutation[33m 1030[2mms[22m[39m
     [33m[2m✓[22m[39m [S4] blocks post-review assertion neutering under pre-review waiver and avoids skip-string FP[33m 2065[2mms[22m[39m
     [33m[2m✓[22m[39m [S5] blocks clobber redirect, inline script write, powershell wrapper and allows quoted gt[33m 443[2mms[22m[39m

[2m Test Files [22m [1m[32m1 passed[39m[22m[90m (1)[39m
[2m      Tests [22m [1m[32m4 passed[39m[22m[90m (4)[39m
[2m   Start at [22m 09:36:02
[2m   Duration [22m 4.09s[2m (tests 94%, import 4%, transform 2%)[22m
```

<!-- SPECRULE:REVIEW:START -->
### Two-Stage Review Record — 2026-12-22T01:36:23.803Z
- Workspace Fingerprint: `97b00bdad32a3b61`
- Artifacts Fingerprint: `109c56fe1271f1b5`
- Review Tier: `strict` (computed: `standard`, reviewer: `subagent`)
- Stage 1 Spec Compliance: PASS
- Stage 2 Code Quality: PASS
- Notes: 独立盲测对抗审查员审计 132 向量复现 9 项缺陷(5 P0 / 3 P1 / 1 P2)，全部修复并沉淀至 v074-blind-audit-hardening.test.ts；官方未改动盲探针 __sr_probe_v074.test.ts (Hash f95114bd27b4d6b0) 由 4/4 FAIL 转 4/4 PASS (10/10 断言)，全仓 43 套测试、typecheck、build 全绿。
<!-- SPECRULE:REVIEW:END -->
