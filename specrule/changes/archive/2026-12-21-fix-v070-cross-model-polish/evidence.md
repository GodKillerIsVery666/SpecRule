# Verification Evidence: fix-v070-cross-model-polish

<!-- Machine-parsed section: keep headings and PASS/FAIL labels in English -->
### Verification Run — 2026-12-21T06:05:59.415Z
- Spec Validation: PASS (0 issue(s))
- Workspace Fingerprint: `b11eae2343bcac7a`
- **Test** (`npm test`): **PASS** (exit 0, 160945ms)
```text
 [32m✓[39m tests/v067-hardening.test.ts [2m([22m[2m9 tests[22m[2m)[22m[33m 154108[2mms[22m[39m
   [32m✓[39m v0.6.7 hardening: probe trust, strict review floors, markdown fences, managed-block & session-start [2m(9)[22m
     [33m[2m✓[22m[39m [S1] blocks CLI --cmd bypass on native-runner probes, enforces non-TTY trust lock on compiled --cmd, and requires matching .probes/receipt.json[33m 32824[2mms[22m[39m
     [33m[2m✓[22m[39m [S2] closes all STRICT review bypasses (host reviewer, override-tier light, non-TTY override/degraded, tampered archive metadata) and audits --force[33m 42370[2mms[22m[39m
     [33m[2m✓[22m[39m [S3] ignores fake headings, scenarios, invariants, REMOVED sections, and specrule-forbid inside Markdown fenced code blocks while preserving body & line numbers and flagging unclosed fences[33m 5960[2mms[22m[39m
     [33m[2m✓[22m[39m [S5] session-start resolves root from Monorepo subdir & Junction cwd, reads live config on same-mtime edit, blocks block-scalar injection, and skips fenced fake invariants[33m 5471[2mms[22m[39m
     [33m[2m✓[22m[39m [S6] probe --promote refuses to clobber existing user tests, stays idempotent on identical content, and blocks symlinks[33m 3187[2mms[22m[39m
     [33m[2m✓[22m[39m [S7] blocks Chinese & English blocking --defer items while allowing negated phrases, and blocks archive --skip-specs when delta specs exist[33m 25805[2mms[22m[39m
     [33m[2m✓[22m[39m [S1] [S2] [S6] blind-probe regressions: blocks non-TTY probeCommand trust, polyglot .cpp + testCommand hijack, unresolvable Go --cmd, deleted probe source, non-TTY spec-gap/tampered degraded archive, deleted artifactsFingerprint, and dynamic import promote rewrite[33m 27399[2mms[22m[39m
     [33m[2m✓[22m[39m [S3] [S4] [S5] [S7] blind-probe regressions: prevents premature fence close, escaped-backtick forbid erasure, fenced contract retirement, symlink/4-space managed-block bypass, session-start YAML sequence/multiline flow, and obfuscated/negated defer & junction skip-specs[33m 10989[2mms[22m[39m

[2m Test Files [22m [1m[32m36 passed[39m[22m[90m (36)[39m
[2m      Tests [22m [1m[32m207 passed[39m[22m[90m (207)[39m
[2m   Start at [22m 14:03:14
[2m   Duration [22m 155.02s[2m (tests 100%)[22m
```
- **Lint** (`npm run typecheck`): **PASS** (exit 0, 4244ms)
```text
> specrule@0.7.0 typecheck
> tsc --noEmit
```
- **Build** (`npm run build`): **PASS** (exit 0, 5304ms)
```text
> specrule@0.7.0 build
> tsc -p tsconfig.json
```

### Adversarial Probe Receipt — 2026-12-21T06:14:54.857Z
- Code Fingerprint: `b11eae2343bcac7a` (unchanged before/after probe)
- Probe Hash: `c068043dec860739` | Cases: 4 | Assertions: 11 | Result: **FAIL** (exit 1, 4324ms)
- Files: specrule/changes/fix-v070-cross-model-polish/.probes/__sr_probe_adversarial.test.ts
```text
[36m [2m❯[22m specrule/changes/fix-v070-cross-model-polish/.probes/__sr_probe_adversarial.test.ts:[2m108:66[22m[39m
    [90m106|[39m       [34mcommitAll[39m(r1[33m,[39m [32m'init'[39m)[33m;[39m
    [90m107|[39m       writeRel(r1, 'tests/StrTest.java', 'class StrTest {\n  static vo…
    [90m108|[39m       expect(computeDiffToTestAudit(r1).addedNegativeAssertions).toBe(…
    [90m   |[39m                                                                  [31m^[39m
    [90m109|[39m
    [90m110|[39m       [34minitGit[39m(r2)[33m;[39m

[31m[2m⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯[4/4]⎯[22m[39m


[2m Test Files [22m [1m[31m1 failed[39m[22m[90m (1)[39m
[2m      Tests [22m [1m[31m4 failed[39m[22m[90m (4)[39m
[2m   Start at [22m 14:14:51
[2m   Duration [22m 2.56s[2m (tests 47%, import 29%, transform 24%)[22m
```

### Adversarial Probe Receipt — 2026-12-21T06:20:16.001Z
- Code Fingerprint: `d7f0debb121e20a9` (unchanged before/after probe)
- Probe Hash: `c068043dec860739` | Cases: 4 | Assertions: 11 | Result: **PASS** (exit 0, 5646ms)
- Files: specrule/changes/fix-v070-cross-model-polish/.probes/__sr_probe_adversarial.test.ts
```text
[1m[30m[46m RUN [49m[39m[22m [36mv5.1.2 [39m[90mF:/ZcodeProject/SpecRule[39m

 [32m✓[39m specrule/changes/fix-v070-cross-model-polish/.probes/__sr_probe_adversarial.test.ts [2m([22m[2m4 tests[22m[2m)[22m[33m 3278[2mms[22m[39m
   [32m✓[39m v0.7.0 cross-model polish blind adversarial probe [2m(4)[22m
     [33m[2m✓[22m[39m [S6] excludes string literals and git diff -U0 partial block comments from negative audit[33m 3235[2mms[22m[39m

[2m Test Files [22m [1m[32m1 passed[39m[22m[90m (1)[39m
[2m      Tests [22m [1m[32m4 passed[39m[22m[90m (4)[39m
[2m   Start at [22m 14:20:11
[2m   Duration [22m 3.96s[2m (tests 88%, transform 7%, import 5%)[22m
```

<!-- Machine-parsed section: keep headings and PASS/FAIL labels in English -->
### Verification Run — 2026-12-21T06:23:23.333Z
- Spec Validation: PASS (0 issue(s))
- Workspace Fingerprint: `d7f0debb121e20a9`
- **Test** (`npm test`): **PASS** (exit 0, 176800ms)
```text
 [32m✓[39m tests/v067-hardening.test.ts [2m([22m[2m9 tests[22m[2m)[22m[33m 168525[2mms[22m[39m
   [32m✓[39m v0.6.7 hardening: probe trust, strict review floors, markdown fences, managed-block & session-start [2m(9)[22m
     [33m[2m✓[22m[39m [S1] blocks CLI --cmd bypass on native-runner probes, enforces non-TTY trust lock on compiled --cmd, and requires matching .probes/receipt.json[33m 35484[2mms[22m[39m
     [33m[2m✓[22m[39m [S2] closes all STRICT review bypasses (host reviewer, override-tier light, non-TTY override/degraded, tampered archive metadata) and audits --force[33m 50446[2mms[22m[39m
     [33m[2m✓[22m[39m [S3] ignores fake headings, scenarios, invariants, REMOVED sections, and specrule-forbid inside Markdown fenced code blocks while preserving body & line numbers and flagging unclosed fences[33m 7714[2mms[22m[39m
     [33m[2m✓[22m[39m [S5] session-start resolves root from Monorepo subdir & Junction cwd, reads live config on same-mtime edit, blocks block-scalar injection, and skips fenced fake invariants[33m 4935[2mms[22m[39m
     [33m[2m✓[22m[39m [S6] probe --promote refuses to clobber existing user tests, stays idempotent on identical content, and blocks symlinks[33m 3729[2mms[22m[39m
     [33m[2m✓[22m[39m [S7] blocks Chinese & English blocking --defer items while allowing negated phrases, and blocks archive --skip-specs when delta specs exist[33m 26914[2mms[22m[39m
     [33m[2m✓[22m[39m [S1] [S2] [S6] blind-probe regressions: blocks non-TTY probeCommand trust, polyglot .cpp + testCommand hijack, unresolvable Go --cmd, deleted probe source, non-TTY spec-gap/tampered degraded archive, deleted artifactsFingerprint, and dynamic import promote rewrite[33m 26964[2mms[22m[39m
     [33m[2m✓[22m[39m [S3] [S4] [S5] [S7] blind-probe regressions: prevents premature fence close, escaped-backtick forbid erasure, fenced contract retirement, symlink/4-space managed-block bypass, session-start YAML sequence/multiline flow, and obfuscated/negated defer & junction skip-specs[33m 12185[2mms[22m[39m

[2m Test Files [22m [1m[32m36 passed[39m[22m[90m (36)[39m
[2m      Tests [22m [1m[32m208 passed[39m[22m[90m (208)[39m
[2m   Start at [22m 14:20:23
[2m   Duration [22m 169.63s[2m (tests 99%)[22m
```
- **Lint** (`npm run typecheck`): **PASS** (exit 0, 4499ms)
```text
> specrule@0.7.0 typecheck
> tsc --noEmit
```
- **Build** (`npm run build`): **PASS** (exit 0, 5378ms)
```text
> specrule@0.7.0 build
> tsc -p tsconfig.json
```

<!-- SPECRULE:REVIEW:START -->
### Two-Stage Review Record — 2026-12-21T06:23:41.990Z
- Workspace Fingerprint: `d7f0debb121e20a9`
- Artifacts Fingerprint: `c14352e97a774809`
- Review Tier: `strict` (computed: `strict`, reviewer: `subagent`)
- Stage 1 Spec Compliance: PASS
- Stage 2 Code Quality: PASS
- Notes: 独立盲测审查完成：79组对抗攻击从35项攻破归零至79/79全防住，官方盲探针4用例11断言PASS，全量36文件208测试绿，覆盖Python点号目标安全白名单、单文件探针指引与纯Java统计
<!-- SPECRULE:REVIEW:END -->
