# Verification Evidence: fix-v073-cross-model-hardening

<!-- Machine-parsed section: keep headings and PASS/FAIL labels in English -->
### Verification Run — 2026-12-21T12:55:52.309Z
- Spec Validation: PASS (0 issue(s))
- Workspace Fingerprint: `a14b735c14d5b562`
- **Test** (`npm test`): **PASS** (exit 0, 145849ms)
```text
     [33m[2m✓[22m[39m [S3] [S4] [S5] [S7] blind-probe regressions: prevents premature fence close, escaped-backtick forbid erasure, fenced contract retirement, symlink/4-space managed-block bypass, session-start YAML sequence/multiline flow, and obfuscated/negated defer & junction skip-specs[33m 9071[2mms[22m[39m
 [32m✓[39m tests/v073-cross-model-hardening.test.ts [2m([22m[2m8 tests[22m[2m)[22m[33m 81410[2mms[22m[39m
   [32m✓[39m v0.7.3 cross-model hardening [2m(8)[22m
     [33m[2m✓[22m[39m [S2] keeps fenced/indented pseudo-Invariant inside requirement body and fails explicitly on malformed/unparseable RENAMED[33m 1538[2mms[22m[39m
     [33m[2m✓[22m[39m [S3] creates, merges (--clean), removes worktrees over >260-char deep paths and supports idempotent merge --clean retry[33m 14996[2mms[22m[39m
     [33m[2m✓[22m[39m [S4] refuses unsafe worktree removals (dirty/external-symlink) and warns against `git stash -u` on dirty primary worktree[33m 8903[2mms[22m[39m
     [33m[2m✓[22m[39m [S5] preserves strict external node_modules rejection and outputs 3-state actionable Fix with --test preserved[33m 3028[2mms[22m[39m
     [33m[2m✓[22m[39m [S6] rejects injected/flag-bypass --red --test without --trust and never persists one-shot CLI --test overrides[33m 3789[2mms[22m[39m
     [33m[2m✓[22m[39m [S7] preserves existing passing same-fingerprint review notes in `finish` and dedup-appends explicit --notes[33m 32150[2mms[22m[39m
     [33m[2m✓[22m[39m [S8] refuses to reuse stale-artifact, lower-tier, or unprobed strict review in `finish`[33m 16984[2mms[22m[39m

[2m Test Files [22m [1m[32m40 passed[39m[22m[90m (40)[39m
[2m      Tests [22m [1m[32m237 passed[39m[22m[90m (237)[39m
[2m   Start at [22m 20:53:23
[2m   Duration [22m 141.71s[2m (tests 99%)[22m
```
- **Lint** (`npm run typecheck`): **PASS** (exit 0, 3033ms)
```text
> specrule@0.7.2 typecheck
> tsc --noEmit
```
- **Build** (`npm run build`): **PASS** (exit 0, 3604ms)
```text
> specrule@0.7.2 build
> tsc -p tsconfig.json
```

### Adversarial Probe Receipt — 2026-12-21T13:08:44.242Z
- Code Fingerprint: `a14b735c14d5b562` (unchanged before/after probe)
- Probe Hash: `2255737bd6428a97` | Cases: 4 | Assertions: 11 | Result: **FAIL** (exit 1, 8319ms)
- Files: specrule/changes/fix-v073-cross-model-hardening/.probes/__sr_probe_v073.test.ts
```text
[36m [2m❯[22m specrule/changes/fix-v073-cross-model-hardening/.probes/__sr_probe_v073.test.ts:[2m131:38[22m[39m
    [90m129|[39m     const fin = await captureJson(() => runFinishCommand('chg-1', { cw…
    [90m130|[39m     [34mexpect[39m(fin[33m.[39mpayload[33m.[39mreviewReused)[33m.[39m[34mtoBe[39m([35mtrue[39m)[33m;[39m
    [90m131|[39m     [34mexpect[39m(fin[33m.[39mpayload[33m.[39mreview[33m.[39mnotes)[33m.[39m[34mtoContain[39m([32m'| auth'[39m)[33m;[39m
    [90m   |[39m                                      [31m^[39m
    [90m132|[39m     expect(fin.payload.review.overrideReason).toBe('explicitly audited…
    [90m133|[39m   })[33m;[39m

[31m[2m⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯[4/4]⎯[22m[39m


[2m Test Files [22m [1m[31m1 failed[39m[22m[90m (1)[39m
[2m      Tests [22m [1m[31m4 failed[39m[22m[90m (4)[39m
[2m   Start at [22m 21:08:36
[2m   Duration [22m 7.28s[2m (tests 80%, import 12%, transform 7%)[22m
```

### Adversarial Probe Receipt — 2026-12-21T13:14:43.475Z
- Code Fingerprint: `ad7fcf85fbcc6d51` (unchanged before/after probe)
- Probe Hash: `2255737bd6428a97` | Cases: 4 | Assertions: 11 | Result: **PASS** (exit 0, 7548ms)
- Files: specrule/changes/fix-v073-cross-model-hardening/.probes/__sr_probe_v073.test.ts
```text
[1m[30m[46m RUN [49m[39m[22m [36mv5.1.2 [39m[90mF:/ZcodeProject/SpecRule[39m

 [32m✓[39m specrule/changes/fix-v073-cross-model-hardening/.probes/__sr_probe_v073.test.ts [2m([22m[2m4 tests[22m[2m)[22m[33m 5679[2mms[22m[39m
   [32m✓[39m Blind adversarial probe — fix-v073-cross-model-hardening [2m(4)[22m
     [33m[2m✓[22m[39m [S5] [S6] verify --red --test does not misdiagnose shell injection as external symlink or emit raw $() in Fix[33m 548[2mms[22m[39m
     [33m[2m✓[22m[39m [S7] finish appends distinct short --notes without substring swallowing and retains overrideReason[33m 5123[2mms[22m[39m

[2m Test Files [22m [1m[32m1 passed[39m[22m[90m (1)[39m
[2m      Tests [22m [1m[32m4 passed[39m[22m[90m (4)[39m
[2m   Start at [22m 21:14:36
[2m   Duration [22m 6.45s[2m (tests 90%, import 5%, transform 5%)[22m
```

<!-- Machine-parsed section: keep headings and PASS/FAIL labels in English -->
### Verification Run — 2026-12-21T13:18:15.348Z
- Spec Validation: PASS (0 issue(s))
- Workspace Fingerprint: `fdbd2e1d6e4d0eeb`
- **Test** (`npm test`): **PASS** (exit 0, 147392ms)
```text
     [33m[2m✓[22m[39m [S3] [S4] [S5] [S7] blind-probe regressions: prevents premature fence close, escaped-backtick forbid erasure, fenced contract retirement, symlink/4-space managed-block bypass, session-start YAML sequence/multiline flow, and obfuscated/negated defer & junction skip-specs[33m 8738[2mms[22m[39m
 [32m✓[39m tests/v073-cross-model-hardening.test.ts [2m([22m[2m8 tests[22m[2m)[22m[33m 83952[2mms[22m[39m
   [32m✓[39m v0.7.3 cross-model hardening [2m(8)[22m
     [33m[2m✓[22m[39m [S2] keeps fenced/indented pseudo-Invariant inside requirement body and fails explicitly on malformed/unparseable RENAMED[33m 1323[2mms[22m[39m
     [33m[2m✓[22m[39m [S3] creates, merges (--clean), removes worktrees over >260-char deep paths and supports idempotent merge --clean retry[33m 15323[2mms[22m[39m
     [33m[2m✓[22m[39m [S4] refuses unsafe worktree removals (dirty/external-symlink) and warns against `git stash -u` on dirty primary worktree[33m 9039[2mms[22m[39m
     [33m[2m✓[22m[39m [S5] preserves strict external node_modules rejection and outputs 3-state actionable Fix with --test preserved[33m 4020[2mms[22m[39m
     [33m[2m✓[22m[39m [S6] rejects injected/flag-bypass --red --test without --trust and never persists one-shot CLI --test overrides[33m 3769[2mms[22m[39m
     [33m[2m✓[22m[39m [S7] preserves existing passing same-fingerprint review notes in `finish` and dedup-appends explicit --notes[33m 34033[2mms[22m[39m
     [33m[2m✓[22m[39m [S8] refuses to reuse stale-artifact, lower-tier, or unprobed strict review in `finish`[33m 16426[2mms[22m[39m

[2m Test Files [22m [1m[32m41 passed[39m[22m[90m (41)[39m
[2m      Tests [22m [1m[32m242 passed[39m[22m[90m (242)[39m
[2m   Start at [22m 21:15:45
[2m   Duration [22m 143.42s[2m (tests 100%)[22m
```
- **Lint** (`npm run typecheck`): **PASS** (exit 0, 3041ms)
```text
> specrule@0.7.3 typecheck
> tsc --noEmit
```
- **Build** (`npm run build`): **PASS** (exit 0, 3546ms)
```text
> specrule@0.7.3 build
> tsc -p tsconfig.json
```

### Adversarial Probe Receipt — 2026-12-21T13:18:25.918Z
- Code Fingerprint: `fdbd2e1d6e4d0eeb` (unchanged before/after probe)
- Probe Hash: `2255737bd6428a97` | Cases: 4 | Assertions: 11 | Result: **PASS** (exit 0, 7163ms)
- Files: specrule/changes/fix-v073-cross-model-hardening/.probes/__sr_probe_v073.test.ts
```text
[1m[30m[46m RUN [49m[39m[22m [36mv5.1.2 [39m[90mF:/ZcodeProject/SpecRule[39m

 [32m✓[39m specrule/changes/fix-v073-cross-model-hardening/.probes/__sr_probe_v073.test.ts [2m([22m[2m4 tests[22m[2m)[22m[33m 5775[2mms[22m[39m
   [32m✓[39m Blind adversarial probe — fix-v073-cross-model-hardening [2m(4)[22m
     [33m[2m✓[22m[39m [S5] [S6] verify --red --test does not misdiagnose shell injection as external symlink or emit raw $() in Fix[33m 528[2mms[22m[39m
     [33m[2m✓[22m[39m [S7] finish appends distinct short --notes without substring swallowing and retains overrideReason[33m 5240[2mms[22m[39m

[2m Test Files [22m [1m[32m1 passed[39m[22m[90m (1)[39m
[2m      Tests [22m [1m[32m4 passed[39m[22m[90m (4)[39m
[2m   Start at [22m 21:18:19
[2m   Duration [22m 6.11s[2m (tests 97%, import 2%, transform 1%)[22m
```

<!-- SPECRULE:REVIEW:START -->
### Two-Stage Review Record — 2026-12-21T13:18:26.742Z
- Workspace Fingerprint: `fdbd2e1d6e4d0eeb`
- Artifacts Fingerprint: `ba664b0ac1a1e0ef`
- Review Tier: `strict` (computed: `strict`, reviewer: `subagent`)
- Stage 1 Spec Compliance: PASS
- Stage 2 Code Quality: PASS
- Notes: 独立盲测审查员审计 72 个对抗向量复现 9 项漏洞（P0×2、P1×4、P2×3），已全部修复并补充 5 项盲测回归单测（tests/v073-blind-audit-hardening.test.ts），官方盲探针 __sr_probe_v073.test.ts（4 用例 11 断言，Probe Hash 2255737bd6428a97）由 4/4 FAIL 翻转为 4/4 PASS，全仓库 41/41 测试文件与 RED->GREEN 守恒及 8/8 场景追溯全绿。
<!-- SPECRULE:REVIEW:END -->
