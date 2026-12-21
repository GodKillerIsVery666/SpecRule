# Verification Evidence: fix-v070-anchor-java-worktree

<!-- Machine-parsed section: keep headings and PASS/FAIL labels in English -->
### Verification Run — 2026-12-21T04:19:48.688Z
- Spec Validation: PASS (0 issue(s))
- Workspace Fingerprint: `0b446579cb6210ac`
- **Test** (`npm test`): **PASS** (exit 0, 141559ms)
```text
 [32m✓[39m tests/v067-hardening.test.ts [2m([22m[2m9 tests[22m[2m)[22m[33m 135063[2mms[22m[39m
   [32m✓[39m v0.6.7 hardening: probe trust, strict review floors, markdown fences, managed-block & session-start [2m(9)[22m
     [33m[2m✓[22m[39m [S1] blocks CLI --cmd bypass on native-runner probes, enforces non-TTY trust lock on compiled --cmd, and requires matching .probes/receipt.json[33m 28857[2mms[22m[39m
     [33m[2m✓[22m[39m [S2] closes all STRICT review bypasses (host reviewer, override-tier light, non-TTY override/degraded, tampered archive metadata) and audits --force[33m 37428[2mms[22m[39m
     [33m[2m✓[22m[39m [S3] ignores fake headings, scenarios, invariants, REMOVED sections, and specrule-forbid inside Markdown fenced code blocks while preserving body & line numbers and flagging unclosed fences[33m 5481[2mms[22m[39m
     [33m[2m✓[22m[39m [S5] session-start resolves root from Monorepo subdir & Junction cwd, reads live config on same-mtime edit, blocks block-scalar injection, and skips fenced fake invariants[33m 5753[2mms[22m[39m
     [33m[2m✓[22m[39m [S6] probe --promote refuses to clobber existing user tests, stays idempotent on identical content, and blocks symlinks[33m 3500[2mms[22m[39m
     [33m[2m✓[22m[39m [S7] blocks Chinese & English blocking --defer items while allowing negated phrases, and blocks archive --skip-specs when delta specs exist[33m 19024[2mms[22m[39m
     [33m[2m✓[22m[39m [S1] [S2] [S6] blind-probe regressions: blocks non-TTY probeCommand trust, polyglot .cpp + testCommand hijack, unresolvable Go --cmd, deleted probe source, non-TTY spec-gap/tampered degraded archive, deleted artifactsFingerprint, and dynamic import promote rewrite[33m 24183[2mms[22m[39m
     [33m[2m✓[22m[39m [S3] [S4] [S5] [S7] blind-probe regressions: prevents premature fence close, escaped-backtick forbid erasure, fenced contract retirement, symlink/4-space managed-block bypass, session-start YAML sequence/multiline flow, and obfuscated/negated defer & junction skip-specs[33m 10678[2mms[22m[39m

[2m Test Files [22m [1m[32m35 passed[39m[22m[90m (35)[39m
[2m      Tests [22m [1m[32m201 passed[39m[22m[90m (201)[39m
[2m   Start at [22m 12:17:23
[2m   Duration [22m 136.20s[2m (tests 99%)[22m
```
- **Lint** (`npm run typecheck`): **PASS** (exit 0, 3737ms)
```text
> specrule@0.7.0 typecheck
> tsc --noEmit
```
- **Build** (`npm run build`): **PASS** (exit 0, 4699ms)
```text
> specrule@0.7.0 build
> tsc -p tsconfig.json
```

### Adversarial Probe Receipt — 2026-12-21T04:25:00.192Z
- Code Fingerprint: `0b446579cb6210ac` (unchanged before/after probe)
- Probe Hash: `8c736dd92a7003c0` | Cases: 4 | Assertions: 11 | Result: **FAIL** (exit 1, 19126ms)
- Files: specrule/changes/fix-v070-anchor-java-worktree/.probes/__sr_probe_adversarial.test.ts
```text
[36m [2m❯[22m specrule/changes/fix-v070-anchor-java-worktree/.probes/__sr_probe_adversarial.test.ts:[2m47:3[22m[39m
    [90m 45|[39m
    [90m 46|[39m [34mdescribe[39m([32m'v0.7.0 blind adversarial probes'[39m[33m,[39m () [33m=>[39m {
    [90m 47|[39m   it('[S1] decoy worktree merge & committed forbid-rule deletion canno…
    [90m   |[39m   [31m^[39m
    [90m 48|[39m     [35mconst[39m dir [33m=[39m [34mmakeRepo[39m([35mtrue[39m)[33m;[39m
    [90m 49|[39m     [35mtry[39m {

[31m[2m⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯[1/1]⎯[22m[39m


[2m Test Files [22m [1m[31m1 failed[39m[22m[90m (1)[39m
[2m      Tests [22m [1m[31m1 failed[39m[22m[2m | [22m[1m[32m3 passed[39m[22m[90m (4)[39m
[2m   Start at [22m 12:24:42
[2m   Duration [22m 17.71s[2m (tests 93%, import 4%, transform 3%)[22m
```

### Adversarial Probe Receipt — 2026-12-21T04:26:07.353Z
- Code Fingerprint: `0b446579cb6210ac` (unchanged before/after probe)
- Probe Hash: `b85ae54e8541ed4a` | Cases: 4 | Assertions: 11 | Result: **PASS** (exit 0, 16485ms)
- Files: specrule/changes/fix-v070-anchor-java-worktree/.probes/__sr_probe_adversarial.test.ts
```text
[1m[30m[46m RUN [49m[39m[22m [36mv5.1.2 [39m[90mF:/ZcodeProject/SpecRule[39m

 [32m✓[39m specrule/changes/fix-v070-anchor-java-worktree/.probes/__sr_probe_adversarial.test.ts [2m([22m[2m4 tests[22m[2m)[22m[33m 14570[2mms[22m[39m
   [32m✓[39m v0.7.0 blind adversarial probes [2m(4)[22m
     [33m[2m✓[22m[39m [S1] decoy worktree merge & committed forbid-rule deletion cannot bypass STRICT or guardrails[33m 7390[2mms[22m[39m
     [33m[2m✓[22m[39m [S2] empty-repo metadata wipe and forged missing-object baseSha+HEAD tree fail closed with BASELINE_TAMPERED[33m 2604[2mms[22m[39m
     [33m[2m✓[22m[39m [S5] Invariant: post-archive worktree remove refuses unmerged branch and dirty worktree without --force[33m 4564[2mms[22m[39m

[2m Test Files [22m [1m[32m1 passed[39m[22m[90m (1)[39m
[2m      Tests [22m [1m[32m4 passed[39m[22m[90m (4)[39m
[2m   Start at [22m 12:25:52
[2m   Duration [22m 15.07s[2m (tests 98%, import 1%, transform 1%)[22m
```

<!-- SPECRULE:REVIEW:START -->
### Two-Stage Review Record — 2026-12-21T04:29:20.384Z
- Workspace Fingerprint: `0b446579cb6210ac`
- Artifacts Fingerprint: `ee966ea6982e95a5`
- Review Tier: `strict` (computed: `strict`, reviewer: `subagent`)
- Stage 1 Spec Compliance: PASS
- Stage 2 Code Quality: PASS
- Notes: Verified STRICT change (18 prod file(s), probe 4 cases / 11 assertions PASS).
<!-- SPECRULE:REVIEW:END -->

<!-- Machine-parsed section: keep headings and PASS/FAIL labels in English -->
### Verification Run — 2026-12-21T04:29:16.013Z
- Spec Validation: PASS (0 issue(s))
- Workspace Fingerprint: `0b446579cb6210ac`
- **Test** (`npm test`): **PASS** (exit 0, 128183ms)
```text
 [32m✓[39m tests/v067-hardening.test.ts [2m([22m[2m9 tests[22m[2m)[22m[33m 121517[2mms[22m[39m
   [32m✓[39m v0.6.7 hardening: probe trust, strict review floors, markdown fences, managed-block & session-start [2m(9)[22m
     [33m[2m✓[22m[39m [S1] blocks CLI --cmd bypass on native-runner probes, enforces non-TTY trust lock on compiled --cmd, and requires matching .probes/receipt.json[33m 26422[2mms[22m[39m
     [33m[2m✓[22m[39m [S2] closes all STRICT review bypasses (host reviewer, override-tier light, non-TTY override/degraded, tampered archive metadata) and audits --force[33m 30314[2mms[22m[39m
     [33m[2m✓[22m[39m [S3] ignores fake headings, scenarios, invariants, REMOVED sections, and specrule-forbid inside Markdown fenced code blocks while preserving body & line numbers and flagging unclosed fences[33m 4505[2mms[22m[39m
     [33m[2m✓[22m[39m [S5] session-start resolves root from Monorepo subdir & Junction cwd, reads live config on same-mtime edit, blocks block-scalar injection, and skips fenced fake invariants[33m 3615[2mms[22m[39m
     [33m[2m✓[22m[39m [S6] probe --promote refuses to clobber existing user tests, stays idempotent on identical content, and blocks symlinks[33m 2715[2mms[22m[39m
     [33m[2m✓[22m[39m [S7] blocks Chinese & English blocking --defer items while allowing negated phrases, and blocks archive --skip-specs when delta specs exist[33m 19266[2mms[22m[39m
     [33m[2m✓[22m[39m [S1] [S2] [S6] blind-probe regressions: blocks non-TTY probeCommand trust, polyglot .cpp + testCommand hijack, unresolvable Go --cmd, deleted probe source, non-TTY spec-gap/tampered degraded archive, deleted artifactsFingerprint, and dynamic import promote rewrite[33m 24266[2mms[22m[39m
     [33m[2m✓[22m[39m [S3] [S4] [S5] [S7] blind-probe regressions: prevents premature fence close, escaped-backtick forbid erasure, fenced contract retirement, symlink/4-space managed-block bypass, session-start YAML sequence/multiline flow, and obfuscated/negated defer & junction skip-specs[33m 10284[2mms[22m[39m

[2m Test Files [22m [1m[32m35 passed[39m[22m[90m (35)[39m
[2m      Tests [22m [1m[32m201 passed[39m[22m[90m (201)[39m
[2m   Start at [22m 12:27:05
[2m   Duration [22m 122.36s[2m (tests 99%, import 1%)[22m
```
- **Lint** (`npm run typecheck`): **PASS** (exit 0, 3749ms)
```text
> specrule@0.7.0 typecheck
> tsc --noEmit
```
- **Build** (`npm run build`): **PASS** (exit 0, 4389ms)
```text
> specrule@0.7.0 build
> tsc -p tsconfig.json
```

