# Verification Evidence: harden-v080-stability-and-dx

<!-- Machine-parsed section: keep headings and PASS/FAIL labels in English -->
### Verification Run — 2026-12-22T02:47:25.451Z
- Spec Validation: PASS (0 issue(s))
- Workspace Fingerprint: `43946718a0d01df6`
- **Test** (`npm test`): **PASS** (exit 0, 193464ms)
```text
 [32m✓[39m tests/v067-hardening.test.ts [2m([22m[2m9 tests[22m[2m)[22m[33m 185042[2mms[22m[39m
   [32m✓[39m v0.6.7 hardening: probe trust, strict review floors, markdown fences, managed-block & session-start [2m(9)[22m
     [33m[2m✓[22m[39m [S1] blocks CLI --cmd bypass on native-runner probes, enforces non-TTY trust lock on compiled --cmd, and requires matching .probes/receipt.json[33m 36543[2mms[22m[39m
     [33m[2m✓[22m[39m [S2] closes all STRICT review bypasses (host reviewer, override-tier light, non-TTY override/degraded, tampered archive metadata) and audits --force[33m 45339[2mms[22m[39m
     [33m[2m✓[22m[39m [S3] ignores fake headings, scenarios, invariants, REMOVED sections, and specrule-forbid inside Markdown fenced code blocks while preserving body & line numbers and flagging unclosed fences[33m 6169[2mms[22m[39m
     [33m[2m✓[22m[39m [S5] session-start resolves root from Monorepo subdir & Junction cwd, reads live config on same-mtime edit, blocks block-scalar injection, and skips fenced fake invariants[33m 5172[2mms[22m[39m
     [33m[2m✓[22m[39m [S6] probe --promote refuses to clobber existing user tests, stays idempotent on identical content, and blocks symlinks[33m 3200[2mms[22m[39m
     [33m[2m✓[22m[39m [S7] blocks Chinese & English blocking --defer items while allowing negated phrases, and blocks archive --skip-specs when delta specs exist[33m 41442[2mms[22m[39m
     [33m[2m✓[22m[39m [S1] [S2] [S6] blind-probe regressions: blocks non-TTY probeCommand trust, polyglot .cpp + testCommand hijack, unresolvable Go --cmd, deleted probe source, non-TTY spec-gap/tampered degraded archive, deleted artifactsFingerprint, and dynamic import promote rewrite[33m 35562[2mms[22m[39m
     [33m[2m✓[22m[39m [S3] [S4] [S5] [S7] blind-probe regressions: prevents premature fence close, escaped-backtick forbid erasure, fenced contract retirement, symlink/4-space managed-block bypass, session-start YAML sequence/multiline flow, and obfuscated/negated defer & junction skip-specs[33m 11487[2mms[22m[39m

[2m Test Files [22m [1m[32m46 passed[39m[22m[90m (46)[39m
[2m      Tests [22m [1m[32m261 passed[39m[22m[90m (261)[39m
[2m   Start at [22m 10:44:08
[2m   Duration [22m 186.23s[2m (tests 99%)[22m
```
- **Lint** (`npm run typecheck`): **PASS** (exit 0, 4754ms)
```text
> specrule@0.7.4 typecheck
> tsc --noEmit
```
- **Build** (`npm run build`): **PASS** (exit 0, 6140ms)
```text
> specrule@0.7.4 build
> tsc -p tsconfig.json
```

### Adversarial Probe Receipt — 2026-12-22T02:57:25.229Z
- Code Fingerprint: `43946718a0d01df6` (unchanged before/after probe)
- Probe Hash: `ec7b5098ed3c639a` | Cases: 4 | Assertions: 10 | Result: **FAIL** (exit 1, 7881ms)
- Files: specrule/changes/harden-v080-stability-and-dx/.probes/__sr_probe_v080_dx.test.ts
```text
[36m [2m❯[22m specrule/changes/harden-v080-stability-and-dx/.probes/__sr_probe_v080_dx.test.ts:[2m144:35[22m[39m
    [90m142|[39m       fs.writeFileSync(rsFile, '#[test]\nfn t1() {\n    assert!(\n    …
    [90m143|[39m       const negatedPositive = computeDiffToTestAudit(rsRepo).addedNega…
    [90m144|[39m       [34mexpect[39m(langWithCmdJunction)[33m.[39m[34mtoBe[39m([32m'python'[39m)[33m;[39m
    [90m   |[39m                                   [31m^[39m
    [90m145|[39m       expect({ assertEqMultiline, msgOnlyEdit, negatedPositive }).toEq…
    [90m146|[39m     } [35mfinally[39m {

[31m[2m⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯[4/4]⎯[22m[39m


[2m Test Files [22m [1m[31m1 failed[39m[22m[90m (1)[39m
[2m      Tests [22m [1m[31m4 failed[39m[22m[90m (4)[39m
[2m   Start at [22m 10:57:18
[2m   Duration [22m 6.38s[2m (tests 68%, import 19%, transform 12%)[22m
```

### Adversarial Probe Receipt — 2026-12-22T03:06:01.487Z
- Code Fingerprint: `13c2c3d919220ed3` (unchanged before/after probe)
- Probe Hash: `ec7b5098ed3c639a` | Cases: 4 | Assertions: 10 | Result: **PASS** (exit 0, 7629ms)
- Files: specrule/changes/harden-v080-stability-and-dx/.probes/__sr_probe_v080_dx.test.ts
```text

warning: in the working copy of 'a.txt', LF will be replaced by CRLF the next time Git touches it
Switched to a new branch 'feat'
warning: in the working copy of 'a.txt', LF will be replaced by CRLF the next time Git touches it
warning: in the working copy of 'tests/g_test.rs', LF will be replaced by CRLF the next time Git touches it
warning: in the working copy of 'tests/g_test.rs', LF will be replaced by CRLF the next time Git touches it
 [32m✓[39m specrule/changes/harden-v080-stability-and-dx/.probes/__sr_probe_v080_dx.test.ts [2m([22m[2m4 tests[22m[2m)[22m[33m 4923[2mms[22m[39m
   [32m✓[39m harden-v080-stability-and-dx adversarial blind probe [2m(4)[22m
     [33m[2m✓[22m[39m [S1] hardens sibling worktree validation, unreachable baseSha+baseTree fallback, and reanchor atomicity[33m 2454[2mms[22m[39m
     [33m[2m✓[22m[39m [S2] [S3] blocks preferred-dir symlink escape in lang probe and fixes Rust multiline diff counting[33m 2203[2mms[22m[39m

[2m Test Files [22m [1m[32m1 passed[39m[22m[90m (1)[39m
[2m      Tests [22m [1m[32m4 passed[39m[22m[90m (4)[39m
[2m   Start at [22m 11:05:55
[2m   Duration [22m 5.96s[2m (tests 86%, import 7%, transform 7%)[22m
```

### Adversarial Probe Receipt — 2026-12-22T03:08:34.448Z
- Code Fingerprint: `ee128c19613e6e2f` (unchanged before/after probe)
- Probe Hash: `ec7b5098ed3c639a` | Cases: 4 | Assertions: 10 | Result: **PASS** (exit 0, 6700ms)
- Files: specrule/changes/harden-v080-stability-and-dx/.probes/__sr_probe_v080_dx.test.ts
```text

warning: in the working copy of 'a.txt', LF will be replaced by CRLF the next time Git touches it
Switched to a new branch 'feat'
warning: in the working copy of 'a.txt', LF will be replaced by CRLF the next time Git touches it
warning: in the working copy of 'tests/g_test.rs', LF will be replaced by CRLF the next time Git touches it
warning: in the working copy of 'tests/g_test.rs', LF will be replaced by CRLF the next time Git touches it
 [32m✓[39m specrule/changes/harden-v080-stability-and-dx/.probes/__sr_probe_v080_dx.test.ts [2m([22m[2m4 tests[22m[2m)[22m[33m 4422[2mms[22m[39m
   [32m✓[39m harden-v080-stability-and-dx adversarial blind probe [2m(4)[22m
     [33m[2m✓[22m[39m [S1] hardens sibling worktree validation, unreachable baseSha+baseTree fallback, and reanchor atomicity[33m 2139[2mms[22m[39m
     [33m[2m✓[22m[39m [S2] [S3] blocks preferred-dir symlink escape in lang probe and fixes Rust multiline diff counting[33m 2048[2mms[22m[39m

[2m Test Files [22m [1m[32m1 passed[39m[22m[90m (1)[39m
[2m      Tests [22m [1m[32m4 passed[39m[22m[90m (4)[39m
[2m   Start at [22m 11:08:29
[2m   Duration [22m 5.08s[2m (tests 91%, import 4%, transform 4%)[22m
```

<!-- Machine-parsed section: keep headings and PASS/FAIL labels in English -->
### Verification Run — 2026-12-22T03:12:17.983Z
- Spec Validation: PASS (0 issue(s))
- Workspace Fingerprint: `ee128c19613e6e2f`
- **Test** (`npm test`): **FAIL** (exit 1, 215450ms)
```text
[36m [2m❯[22m tests/v073-cross-model-hardening.test.ts:[2m396:91[22m[39m
    [90m394|[39m     }[33m;[39m
    [90m395|[39m     fs.writeFileSync(metaPath, YAML.stringify(meta, { indent: 2 }), 'u…
    [90m396|[39m     expect(() => removeChangeWorktree(repo, 'guard-wt', { slice: 'spoo…
    [90m   |[39m                                                                                           [31m^[39m
    [90m397|[39m     expect(fs.existsSync(path.join(victimDir, 'precious.txt'))).toBe(t…
    [90m398|[39m   })[33m;[39m

[31m[2m⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯[1/1]⎯[22m[39m


[2m Test Files [22m [1m[31m1 failed[39m[22m[2m | [22m[1m[32m46 passed[39m[22m[90m (47)[39m
[2m      Tests [22m [1m[31m1 failed[39m[22m[2m | [22m[1m[32m264 passed[39m[22m[90m (265)[39m
[2m   Start at [22m 11:08:41
[2m   Duration [22m 208.59s[2m (tests 99%)[22m
```
- **Lint** (`npm run typecheck`): **PASS** (exit 0, 3253ms)
```text
> specrule@0.8.0 typecheck
> tsc --noEmit
```
- **Build** (`npm run build`): **PASS** (exit 0, 4202ms)
```text
> specrule@0.8.0 build
> tsc -p tsconfig.json
```

### Adversarial Probe Receipt — 2026-12-22T03:14:41.644Z
- Code Fingerprint: `19c05b5af48e47a7` (unchanged before/after probe)
- Probe Hash: `ec7b5098ed3c639a` | Cases: 4 | Assertions: 10 | Result: **PASS** (exit 0, 23164ms)
- Files: specrule/changes/harden-v080-stability-and-dx/.probes/__sr_probe_v080_dx.test.ts
```text

warning: in the working copy of 'a.txt', LF will be replaced by CRLF the next time Git touches it
Switched to a new branch 'feat'
warning: in the working copy of 'a.txt', LF will be replaced by CRLF the next time Git touches it
warning: in the working copy of 'tests/g_test.rs', LF will be replaced by CRLF the next time Git touches it
warning: in the working copy of 'tests/g_test.rs', LF will be replaced by CRLF the next time Git touches it
 [32m✓[39m specrule/changes/harden-v080-stability-and-dx/.probes/__sr_probe_v080_dx.test.ts [2m([22m[2m4 tests[22m[2m)[22m[33m 19172[2mms[22m[39m
   [32m✓[39m harden-v080-stability-and-dx adversarial blind probe [2m(4)[22m
     [33m[2m✓[22m[39m [S1] hardens sibling worktree validation, unreachable baseSha+baseTree fallback, and reanchor atomicity[33m 7424[2mms[22m[39m
     [33m[2m✓[22m[39m [S2] [S3] blocks preferred-dir symlink escape in lang probe and fixes Rust multiline diff counting[33m 11466[2mms[22m[39m

[2m Test Files [22m [1m[32m1 passed[39m[22m[90m (1)[39m
[2m      Tests [22m [1m[32m4 passed[39m[22m[90m (4)[39m
[2m   Start at [22m 11:14:19
[2m   Duration [22m 19.92s[2m (tests 98%, import 1%, transform 1%)[22m
```

<!-- Machine-parsed section: keep headings and PASS/FAIL labels in English -->
### Verification Run — 2026-12-22T03:21:03.499Z
- Spec Validation: PASS (0 issue(s))
- Workspace Fingerprint: `19c05b5af48e47a7`
- **Test** (`npm test`): **FAIL** (exit 1, 367336ms)
```text
[36m [2m❯[22m tests/v074-blind-audit-hardening.test.ts:[2m238:3[22m[39m
    [90m236|[39m   })[33m;[39m
    [90m237|[39m
    [90m238|[39m   it('[S4] blocks post-review assertion neutering, early return, Node/…
    [90m   |[39m   [31m^[39m
    [90m239|[39m     [35mconst[39m setupWaived [33m=[39m [35masync[39m () [33m=>[39m {
    [90m240|[39m       [35mconst[39m dir [33m=[39m [34mmakeTempRepo[39m([32m'sr-v074-ba-s4-'[39m)[33m;[39m

[31m[2m⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯[3/3]⎯[22m[39m


[2m Test Files [22m [1m[31m3 failed[39m[22m[2m | [22m[1m[32m44 passed[39m[22m[90m (47)[39m
[2m      Tests [22m [1m[31m3 failed[39m[22m[2m | [22m[1m[32m262 passed[39m[22m[90m (265)[39m
[2m   Start at [22m 11:15:04
[2m   Duration [22m 346.51s[2m (tests 100%)[22m
```
- **Lint** (`npm run typecheck`): **PASS** (exit 0, 5884ms)
```text
> specrule@0.8.0 typecheck
> tsc --noEmit
```
- **Build** (`npm run build`): **PASS** (exit 0, 6477ms)
```text
> specrule@0.8.0 build
> tsc -p tsconfig.json
```

<!-- Machine-parsed section: keep headings and PASS/FAIL labels in English -->
### Verification Run — 2026-12-22T03:24:52.378Z
- Spec Validation: PASS (0 issue(s))
- Workspace Fingerprint: `19c05b5af48e47a7`
- **Test** (`npm test`): **PASS** (exit 0, 198799ms)
```text
 [32m✓[39m tests/v067-hardening.test.ts [2m([22m[2m9 tests[22m[2m)[22m[33m 190093[2mms[22m[39m
   [32m✓[39m v0.6.7 hardening: probe trust, strict review floors, markdown fences, managed-block & session-start [2m(9)[22m
     [33m[2m✓[22m[39m [S1] blocks CLI --cmd bypass on native-runner probes, enforces non-TTY trust lock on compiled --cmd, and requires matching .probes/receipt.json[33m 41071[2mms[22m[39m
     [33m[2m✓[22m[39m [S2] closes all STRICT review bypasses (host reviewer, override-tier light, non-TTY override/degraded, tampered archive metadata) and audits --force[33m 49495[2mms[22m[39m
     [33m[2m✓[22m[39m [S3] ignores fake headings, scenarios, invariants, REMOVED sections, and specrule-forbid inside Markdown fenced code blocks while preserving body & line numbers and flagging unclosed fences[33m 6519[2mms[22m[39m
     [33m[2m✓[22m[39m [S5] session-start resolves root from Monorepo subdir & Junction cwd, reads live config on same-mtime edit, blocks block-scalar injection, and skips fenced fake invariants[33m 4640[2mms[22m[39m
     [33m[2m✓[22m[39m [S6] probe --promote refuses to clobber existing user tests, stays idempotent on identical content, and blocks symlinks[33m 3356[2mms[22m[39m
     [33m[2m✓[22m[39m [S7] blocks Chinese & English blocking --defer items while allowing negated phrases, and blocks archive --skip-specs when delta specs exist[33m 39815[2mms[22m[39m
     [33m[2m✓[22m[39m [S1] [S2] [S6] blind-probe regressions: blocks non-TTY probeCommand trust, polyglot .cpp + testCommand hijack, unresolvable Go --cmd, deleted probe source, non-TTY spec-gap/tampered degraded archive, deleted artifactsFingerprint, and dynamic import promote rewrite[33m 33748[2mms[22m[39m
     [33m[2m✓[22m[39m [S3] [S4] [S5] [S7] blind-probe regressions: prevents premature fence close, escaped-backtick forbid erasure, fenced contract retirement, symlink/4-space managed-block bypass, session-start YAML sequence/multiline flow, and obfuscated/negated defer & junction skip-specs[33m 11381[2mms[22m[39m

[2m Test Files [22m [1m[32m47 passed[39m[22m[90m (47)[39m
[2m      Tests [22m [1m[32m265 passed[39m[22m[90m (265)[39m
[2m   Start at [22m 11:21:31
[2m   Duration [22m 191.34s[2m (tests 99%)[22m
```
- **Lint** (`npm run typecheck`): **PASS** (exit 0, 3959ms)
```text
> specrule@0.8.0 typecheck
> tsc --noEmit
```
- **Build** (`npm run build`): **PASS** (exit 0, 5169ms)
```text
> specrule@0.8.0 build
> tsc -p tsconfig.json
```

<!-- SPECRULE:REVIEW:START -->
### Two-Stage Review Record — 2026-12-22T03:25:09.568Z
- Workspace Fingerprint: `19c05b5af48e47a7`
- Artifacts Fingerprint: `36e8124c6801dfa8`
- Review Tier: `strict` (computed: `strict`, reviewer: `subagent`)
- Stage 1 Spec Compliance: PASS
- Stage 2 Code Quality: PASS
- Notes: 独立盲测审查员73aeb633探针ec7b5098ed3c639a检出5个P0+6个P1+3个P2，已拆分helper-strip.ts与git-commits-anchor.ts并全部修复沉淀回归测试，探针4/4(10/10)翻转PASS，全仓47/47(265/265)与lint:size<=744全绿
<!-- SPECRULE:REVIEW:END -->
