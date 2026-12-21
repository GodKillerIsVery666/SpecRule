# Verification Evidence: fix-node20-22-tap-esm-red

<!-- Machine-parsed section: keep headings and PASS/FAIL labels in English -->
### Verification Run — 2026-12-21T11:59:03.505Z
- Spec Validation: PASS (1 issue(s))
- Workspace Fingerprint: `5416060bfe9e8a40`
- **Test** (`npm test`): **PASS** (exit 0, 157273ms)
```text
 [32m✓[39m tests/v067-hardening.test.ts [2m([22m[2m9 tests[22m[2m)[22m[33m 152121[2mms[22m[39m
   [32m✓[39m v0.6.7 hardening: probe trust, strict review floors, markdown fences, managed-block & session-start [2m(9)[22m
     [33m[2m✓[22m[39m [S1] blocks CLI --cmd bypass on native-runner probes, enforces non-TTY trust lock on compiled --cmd, and requires matching .probes/receipt.json[33m 29817[2mms[22m[39m
     [33m[2m✓[22m[39m [S2] closes all STRICT review bypasses (host reviewer, override-tier light, non-TTY override/degraded, tampered archive metadata) and audits --force[33m 45657[2mms[22m[39m
     [33m[2m✓[22m[39m [S3] ignores fake headings, scenarios, invariants, REMOVED sections, and specrule-forbid inside Markdown fenced code blocks while preserving body & line numbers and flagging unclosed fences[33m 5648[2mms[22m[39m
     [33m[2m✓[22m[39m [S5] session-start resolves root from Monorepo subdir & Junction cwd, reads live config on same-mtime edit, blocks block-scalar injection, and skips fenced fake invariants[33m 4512[2mms[22m[39m
     [33m[2m✓[22m[39m [S6] probe --promote refuses to clobber existing user tests, stays idempotent on identical content, and blocks symlinks[33m 3155[2mms[22m[39m
     [33m[2m✓[22m[39m [S7] blocks Chinese & English blocking --defer items while allowing negated phrases, and blocks archive --skip-specs when delta specs exist[33m 30606[2mms[22m[39m
     [33m[2m✓[22m[39m [S1] [S2] [S6] blind-probe regressions: blocks non-TTY probeCommand trust, polyglot .cpp + testCommand hijack, unresolvable Go --cmd, deleted probe source, non-TTY spec-gap/tampered degraded archive, deleted artifactsFingerprint, and dynamic import promote rewrite[33m 23479[2mms[22m[39m
     [33m[2m✓[22m[39m [S3] [S4] [S5] [S7] blind-probe regressions: prevents premature fence close, escaped-backtick forbid erasure, fenced contract retirement, symlink/4-space managed-block bypass, session-start YAML sequence/multiline flow, and obfuscated/negated defer & junction skip-specs[33m 9106[2mms[22m[39m

[2m Test Files [22m [1m[32m39 passed[39m[22m[90m (39)[39m
[2m      Tests [22m [1m[32m229 passed[39m[22m[90m (229)[39m
[2m   Start at [22m 19:56:16
[2m   Duration [22m 153.11s[2m (tests 99%)[22m
```
- **Lint** (`npm run typecheck`): **PASS** (exit 0, 9598ms)
```text
> specrule@0.7.2 typecheck
> tsc --noEmit
```
- **Build** (`npm run build`): **PASS** (exit 0, 3886ms)
```text
> specrule@0.7.2 build
> tsc -p tsconfig.json
```

<!-- SPECRULE:REVIEW:START -->
### Two-Stage Review Record — 2026-12-21T11:59:42.236Z
- Workspace Fingerprint: `5416060bfe9e8a40`
- Artifacts Fingerprint: `fb1c83794d111d40`
- Review Tier: `light` (computed: `light`, reviewer: `host`, DEGRADED: single-context)
- Stage 1 Spec Compliance: SKIPPED
- Stage 2 Code Quality: PASS
- Notes: 已验证 Node 20/22 TAP # 前缀 ESM 缺导出归为 weak RED，真实 TAP SyntaxError 与已导出符号伪造均严格拒为 invalid/RED_RECEIPT_INVALID。
<!-- SPECRULE:REVIEW:END -->
