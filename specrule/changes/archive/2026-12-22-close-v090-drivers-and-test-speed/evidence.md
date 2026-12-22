# Verification Evidence: close-v090-drivers-and-test-speed

<!-- Machine-parsed section: keep headings and PASS/FAIL labels in English -->
### Verification Run — 2026-12-22T06:54:21.072Z
- Spec Validation: PASS (0 issue(s))
- Workspace Fingerprint: `2824b083b94b3406`
- **Test** (`npm test`): **PASS** (exit 0, 186283ms)
```text
 [32m✓[39m tests/v067-hardening.test.ts [2m([22m[2m9 tests[22m[2m)[22m[33m 175697[2mms[22m[39m
   [32m✓[39m v0.6.7 hardening: probe trust, strict review floors, markdown fences, managed-block & session-start [2m(9)[22m
     [33m[2m✓[22m[39m [S1] blocks CLI --cmd bypass on native-runner probes, enforces non-TTY trust lock on compiled --cmd, and requires matching .probes/receipt.json[33m 38504[2mms[22m[39m
     [33m[2m✓[22m[39m [S2] closes all STRICT review bypasses (host reviewer, override-tier light, non-TTY override/degraded, tampered archive metadata) and audits --force[33m 42614[2mms[22m[39m
     [33m[2m✓[22m[39m [S3] ignores fake headings, scenarios, invariants, REMOVED sections, and specrule-forbid inside Markdown fenced code blocks while preserving body & line numbers and flagging unclosed fences[33m 5194[2mms[22m[39m
     [33m[2m✓[22m[39m [S5] session-start resolves root from Monorepo subdir & Junction cwd, reads live config on same-mtime edit, blocks block-scalar injection, and skips fenced fake invariants[33m 4087[2mms[22m[39m
     [33m[2m✓[22m[39m [S6] probe --promote refuses to clobber existing user tests, stays idempotent on identical content, and blocks symlinks[33m 3345[2mms[22m[39m
     [33m[2m✓[22m[39m [S7] blocks Chinese & English blocking --defer items while allowing negated phrases, and blocks archive --skip-specs when delta specs exist[33m 36639[2mms[22m[39m
     [33m[2m✓[22m[39m [S1] [S2] [S6] blind-probe regressions: blocks non-TTY probeCommand trust, polyglot .cpp + testCommand hijack, unresolvable Go --cmd, deleted probe source, non-TTY spec-gap/tampered degraded archive, deleted artifactsFingerprint, and dynamic import promote rewrite[33m 33704[2mms[22m[39m
     [33m[2m✓[22m[39m [S3] [S4] [S5] [S7] blind-probe regressions: prevents premature fence close, escaped-backtick forbid erasure, fenced contract retirement, symlink/4-space managed-block bypass, session-start YAML sequence/multiline flow, and obfuscated/negated defer & junction skip-specs[33m 11506[2mms[22m[39m

[2m Test Files [22m [1m[32m49 passed[39m[22m[90m (49)[39m
[2m      Tests [22m [1m[32m272 passed[39m[22m[90m (272)[39m
[2m   Start at [22m 14:51:12
[2m   Duration [22m 178.88s[2m (tests 98%, import 1%, transform 1%)[22m
```
- **Lint** (`npm run typecheck`): **PASS** (exit 0, 4383ms)
```text
> specrule@0.8.1 typecheck
> tsc --noEmit
```
- **Build** (`npm run build`): **PASS** (exit 0, 5351ms)
```text
> specrule@0.8.1 build
> tsc -p tsconfig.json
```

### Adversarial Probe Receipt — 2026-12-22T07:01:48.467Z
- Code Fingerprint: `2824b083b94b3406` (unchanged before/after probe)
- Probe Hash: `52d810604275bd3d` | Cases: 4 | Assertions: 12 | Result: **FAIL** (exit 1, 7281ms)
- Files: specrule/changes/close-v090-drivers-and-test-speed/.probes/__sr_probe_v090_drivers.test.ts
```text
[31m[1mAssertionError[22m: expected 'specrule verify demo --red --trust --…' not to contain '\u001b'[39m

Expected: [32m""[39m
Received: [31m"specrule verify demo --red --trust --test "dotnet test --filter [31mRED[0m""[39m

[36m [2m❯[22m specrule/changes/close-v090-drivers-and-test-speed/.probes/__sr_probe_v090_drivers.test.ts:[2m114:41[22m[39m


[31m[2m⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯[4/4]⎯[22m[39m


[2m Test Files [22m [1m[31m1 failed[39m[22m[90m (1)[39m
[2m      Tests [22m [1m[31m4 failed[39m[22m[90m (4)[39m
[2m   Start at [22m 15:01:42
[2m   Duration [22m 5.50s[2m (tests 65%, import 21%, transform 14%)[22m
```

### Adversarial Probe Receipt — 2026-12-22T07:06:10.523Z
- Code Fingerprint: `d60e7c617a2ebc82` (unchanged before/after probe)
- Probe Hash: `52d810604275bd3d` | Cases: 4 | Assertions: 12 | Result: **PASS** (exit 0, 6164ms)
- Files: specrule/changes/close-v090-drivers-and-test-speed/.probes/__sr_probe_v090_drivers.test.ts
```text
[1m[30m[46m RUN [49m[39m[22m [36mv5.1.2 [39m[90mF:/ZcodeProject/SpecRule[39m

 [32m✓[39m specrule/changes/close-v090-drivers-and-test-speed/.probes/__sr_probe_v090_drivers.test.ts [2m([22m[2m4 tests[22m[2m)[22m[33m 3839[2mms[22m[39m
   [32m✓[39m v0.9.0 compiled-driver blind adversarial probe [2m(4)[22m
     [33m[2m✓[22m[39m [S2] never echoes ANSI escapes or raw shell metacharacters in non-TTY verify diagnostics[33m 3805[2mms[22m[39m

[2m Test Files [22m [1m[32m1 passed[39m[22m[90m (1)[39m
[2m      Tests [22m [1m[32m4 passed[39m[22m[90m (4)[39m
[2m   Start at [22m 15:06:05
[2m   Duration [22m 4.52s[2m (tests 89%, import 6%, transform 5%)[22m
```

<!-- Machine-parsed section: keep headings and PASS/FAIL labels in English -->
### Verification Run — 2026-12-22T07:10:22.375Z
- Spec Validation: PASS (0 issue(s))
- Workspace Fingerprint: `d60e7c617a2ebc82`
- **Test** (`npm test`): **PASS** (exit 0, 192138ms)
```text
 [32m✓[39m tests/v067-hardening.test.ts [2m([22m[2m9 tests[22m[2m)[22m[33m 183236[2mms[22m[39m
   [32m✓[39m v0.6.7 hardening: probe trust, strict review floors, markdown fences, managed-block & session-start [2m(9)[22m
     [33m[2m✓[22m[39m [S1] blocks CLI --cmd bypass on native-runner probes, enforces non-TTY trust lock on compiled --cmd, and requires matching .probes/receipt.json[33m 36895[2mms[22m[39m
     [33m[2m✓[22m[39m [S2] closes all STRICT review bypasses (host reviewer, override-tier light, non-TTY override/degraded, tampered archive metadata) and audits --force[33m 44820[2mms[22m[39m
     [33m[2m✓[22m[39m [S3] ignores fake headings, scenarios, invariants, REMOVED sections, and specrule-forbid inside Markdown fenced code blocks while preserving body & line numbers and flagging unclosed fences[33m 6156[2mms[22m[39m
     [33m[2m✓[22m[39m [S5] session-start resolves root from Monorepo subdir & Junction cwd, reads live config on same-mtime edit, blocks block-scalar injection, and skips fenced fake invariants[33m 5315[2mms[22m[39m
     [33m[2m✓[22m[39m [S6] probe --promote refuses to clobber existing user tests, stays idempotent on identical content, and blocks symlinks[33m 4086[2mms[22m[39m
     [33m[2m✓[22m[39m [S7] blocks Chinese & English blocking --defer items while allowing negated phrases, and blocks archive --skip-specs when delta specs exist[33m 40231[2mms[22m[39m
     [33m[2m✓[22m[39m [S1] [S2] [S6] blind-probe regressions: blocks non-TTY probeCommand trust, polyglot .cpp + testCommand hijack, unresolvable Go --cmd, deleted probe source, non-TTY spec-gap/tampered degraded archive, deleted artifactsFingerprint, and dynamic import promote rewrite[33m 34509[2mms[22m[39m
     [33m[2m✓[22m[39m [S3] [S4] [S5] [S7] blind-probe regressions: prevents premature fence close, escaped-backtick forbid erasure, fenced contract retirement, symlink/4-space managed-block bypass, session-start YAML sequence/multiline flow, and obfuscated/negated defer & junction skip-specs[33m 11084[2mms[22m[39m

[2m Test Files [22m [1m[32m50 passed[39m[22m[90m (50)[39m
[2m      Tests [22m [1m[32m274 passed[39m[22m[90m (274)[39m
[2m   Start at [22m 15:07:07
[2m   Duration [22m 184.46s[2m (tests 99%)[22m
```
- **Lint** (`npm run typecheck`): **PASS** (exit 0, 4652ms)
```text
> specrule@0.8.1 typecheck
> tsc --noEmit
```
- **Build** (`npm run build`): **PASS** (exit 0, 5945ms)
```text
> specrule@0.8.1 build
> tsc -p tsconfig.json
```

<!-- SPECRULE:REVIEW:START -->
### Two-Stage Review Record — 2026-12-22T07:10:28.741Z
- Workspace Fingerprint: `d60e7c617a2ebc82`
- Artifacts Fingerprint: `969b18a4446d6d79`
- Review Tier: `strict` (computed: `standard`, reviewer: `subagent`)
- Stage 1 Spec Compliance: PASS
- Stage 2 Code Quality: PASS
- Notes: 独立盲审78a69139探针52d810604275bd3d检出5个P1+5个P2（dotnet斜杠开关、ctest短横线选项、Maven/Gradle松散匹配、非TTY ANSI/shell脱敏、resolveSystemExecutableOutsideRepo符号链接逃逸等），已拆compiled-specializers.ts全修并沉淀v090-drivers-blind-audit.test.ts，原探针4/4(12/12)翻转PASS，全仓50套件与lint:size<=744全绿
<!-- SPECRULE:REVIEW:END -->
