# Verification Evidence: fix-v073-linux-longpath-test

<!-- Machine-parsed section: keep headings and PASS/FAIL labels in English -->
### Verification Run — 2026-12-22T00:00:59.682Z
- Spec Validation: PASS (1 issue(s))
- Workspace Fingerprint: `17bf3df499593842`
- **Test** (`npm test`): **PASS** (exit 0, 172777ms)
```text
     [33m[2m✓[22m[39m [S3] [S4] [S5] [S7] blind-probe regressions: prevents premature fence close, escaped-backtick forbid erasure, fenced contract retirement, symlink/4-space managed-block bypass, session-start YAML sequence/multiline flow, and obfuscated/negated defer & junction skip-specs[33m 9640[2mms[22m[39m
 [32m✓[39m tests/v073-cross-model-hardening.test.ts [2m([22m[2m8 tests[22m[2m)[22m[33m 94550[2mms[22m[39m
   [32m✓[39m v0.7.3 cross-model hardening [2m(8)[22m
     [33m[2m✓[22m[39m [S2] keeps fenced/indented pseudo-Invariant inside requirement body and fails explicitly on malformed/unparseable RENAMED[33m 1572[2mms[22m[39m
     [33m[2m✓[22m[39m [S3] creates, merges (--clean), removes worktrees over >260-char deep paths and supports idempotent merge --clean retry[33m 16799[2mms[22m[39m
     [33m[2m✓[22m[39m [S4] refuses unsafe worktree removals (dirty/external-symlink) and warns against `git stash -u` on dirty primary worktree[33m 10436[2mms[22m[39m
     [33m[2m✓[22m[39m [S5] preserves strict external node_modules rejection and outputs 3-state actionable Fix with --test preserved[33m 4470[2mms[22m[39m
     [33m[2m✓[22m[39m [S6] rejects injected/flag-bypass --red --test without --trust and never persists one-shot CLI --test overrides[33m 4237[2mms[22m[39m
     [33m[2m✓[22m[39m [S7] preserves existing passing same-fingerprint review notes in `finish` and dedup-appends explicit --notes[33m 38789[2mms[22m[39m
     [33m[2m✓[22m[39m [S8] refuses to reuse stale-artifact, lower-tier, or unprobed strict review in `finish`[33m 18224[2mms[22m[39m

[2m Test Files [22m [1m[32m41 passed[39m[22m[90m (41)[39m
[2m      Tests [22m [1m[32m242 passed[39m[22m[90m (242)[39m
[2m   Start at [22m 07:58:04
[2m   Duration [22m 167.77s[2m (tests 100%)[22m
```
- **Lint** (`npm run typecheck`): **PASS** (exit 0, 3180ms)
```text
> specrule@0.7.3 typecheck
> tsc --noEmit
```
- **Build** (`npm run build`): **PASS** (exit 0, 4118ms)
```text
> specrule@0.7.3 build
> tsc -p tsconfig.json
```

<!-- Machine-parsed section: keep headings and PASS/FAIL labels in English -->
### Verification Run — 2026-12-22T00:04:31.397Z
- Spec Validation: PASS (0 issue(s))
- Workspace Fingerprint: `c30d4c630750757f`
- **Test** (`npm test`): **PASS** (exit 0, 160682ms)
```text
 [32m✓[39m tests/v067-hardening.test.ts [2m([22m[2m9 tests[22m[2m)[22m[33m 155111[2mms[22m[39m
   [32m✓[39m v0.6.7 hardening: probe trust, strict review floors, markdown fences, managed-block & session-start [2m(9)[22m
     [33m[2m✓[22m[39m [S1] blocks CLI --cmd bypass on native-runner probes, enforces non-TTY trust lock on compiled --cmd, and requires matching .probes/receipt.json[33m 30734[2mms[22m[39m
     [33m[2m✓[22m[39m [S2] closes all STRICT review bypasses (host reviewer, override-tier light, non-TTY override/degraded, tampered archive metadata) and audits --force[33m 38408[2mms[22m[39m
     [33m[2m✓[22m[39m [S3] ignores fake headings, scenarios, invariants, REMOVED sections, and specrule-forbid inside Markdown fenced code blocks while preserving body & line numbers and flagging unclosed fences[33m 5828[2mms[22m[39m
     [33m[2m✓[22m[39m [S5] session-start resolves root from Monorepo subdir & Junction cwd, reads live config on same-mtime edit, blocks block-scalar injection, and skips fenced fake invariants[33m 4166[2mms[22m[39m
     [33m[2m✓[22m[39m [S6] probe --promote refuses to clobber existing user tests, stays idempotent on identical content, and blocks symlinks[33m 2948[2mms[22m[39m
     [33m[2m✓[22m[39m [S7] blocks Chinese & English blocking --defer items while allowing negated phrases, and blocks archive --skip-specs when delta specs exist[33m 37691[2mms[22m[39m
     [33m[2m✓[22m[39m [S1] [S2] [S6] blind-probe regressions: blocks non-TTY probeCommand trust, polyglot .cpp + testCommand hijack, unresolvable Go --cmd, deleted probe source, non-TTY spec-gap/tampered degraded archive, deleted artifactsFingerprint, and dynamic import promote rewrite[33m 26233[2mms[22m[39m
     [33m[2m✓[22m[39m [S3] [S4] [S5] [S7] blind-probe regressions: prevents premature fence close, escaped-backtick forbid erasure, fenced contract retirement, symlink/4-space managed-block bypass, session-start YAML sequence/multiline flow, and obfuscated/negated defer & junction skip-specs[33m 9004[2mms[22m[39m

[2m Test Files [22m [1m[32m41 passed[39m[22m[90m (41)[39m
[2m      Tests [22m [1m[32m242 passed[39m[22m[90m (242)[39m
[2m   Start at [22m 08:01:47
[2m   Duration [22m 156.05s[2m (tests 100%)[22m
```
- **Lint** (`npm run typecheck`): **PASS** (exit 0, 3283ms)
```text
> specrule@0.7.3 typecheck
> tsc --noEmit
```
- **Build** (`npm run build`): **PASS** (exit 0, 4079ms)
```text
> specrule@0.7.3 build
> tsc -p tsconfig.json
```

<!-- SPECRULE:REVIEW:START -->
### Two-Stage Review Record — 2026-12-22T00:04:34.827Z
- Workspace Fingerprint: `c30d4c630750757f`
- Artifacts Fingerprint: `17e261cc420f36bc`
- Review Tier: `light` (computed: `light`, reviewer: `host`, DEGRADED: single-context)
- Stage 1 Spec Compliance: SKIPPED
- Stage 2 Code Quality: PASS
- Notes: 已验证动态目录填充使 [S3] 初始仓 <248 字符且 worktree 最深路径在 Windows/macOS/Ubuntu /tmp 恒超 260 字符，[S4] 脏主树/脏切片/外部 symlink 负向边界全部拦截，并修复 P2-8 相对 worktree 路径在 macOS /var->/private/var 符号链接临时目录下的 canonical 相对路径计算。
<!-- SPECRULE:REVIEW:END -->
