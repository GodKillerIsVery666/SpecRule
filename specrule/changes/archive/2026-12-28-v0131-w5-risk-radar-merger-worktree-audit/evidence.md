# Verification Evidence: v0131-w5-risk-radar-merger-worktree-audit

<!-- Machine-parsed section: keep headings and PASS/FAIL labels in English -->
### Verification Run — 2026-12-28T05:48:21.671Z
- Spec Validation: PASS (0 issue(s))
- Workspace Fingerprint: `fb3771bfb6e7fa2e`
- **Test** (`npm test`): **FAIL** (exit 1, 146407ms)
```text
     [33m[2m✓[22m[39m [S5] echoes --allow-no-red waiver in STRICT PROBE_EVIDENCE_REQUIRED Next command hint without prematurely persisting waiver[33m 10076[2mms[22m[39m
     [33m[2m✓[22m[39m [S1] [S2] [S3] [S4] [S5] locks all 17 blind-probe regressions (decoy .git, out-of-boundary root, symlinked vitest RCE, Go ./... wildcard, describe default-arg / Python globals / Go init / TS return-type helper, Chinese duplicate/traceability, and shell-safe waiver echo)[33m 6002[2mms[22m[39m
 [32m✓[39m tests/verify-and-diff.test.ts [2m([22m[2m6 tests[22m[2m)[22m[33m 20484[2mms[22m[39m
   [32m✓[39m diff preview, content-tree fingerprinting & deterministic verifier [2m(6)[22m
     [33m[2m✓[22m[39m executes verification commands, rejects zero-command runs, and enforces streaming hang detection + CPU liveness + maxTimeoutMs[33m 15695[2mms[22m[39m
     [33m[2m✓[22m[39m content-tree fingerprint survives git add, git commit, and tasks.md checkoff, yet catches Chinese filename, spec, config, and non-Git edits[33m 4427[2mms[22m[39m

[31m⎯⎯⎯⎯⎯⎯⎯[39m[1m[41m Failed Tests 2 [49m[22m[31m⎯⎯⎯⎯⎯⎯⎯[39m

[41m[1m FAIL [22m[49m tests/v0125-deepwater-fixes.test.ts[2m > [22mv0.12.5 Deep-Water Crucible Fixes (D1/D2/D3/D5/D6/D7)[2m > [22m[S1] [S5] [S6] [S7] closes all Helium blind-audit PoCs: parenthesized/chained deref writes, type-position smuggling, raw-string comment desync, stub Husky shims, case-sensitive net.Listen, and anchored CLI warning compaction
[31m[1mAssertionError[22m: expected '<<SR_BLOCK:s1_base>>' not to be '<<SR_BLOCK:s1_base>>' // Object.is equality[39m
[36m [2m❯[22m assertRustBlocked tests/v0125-deepwater-fixes.test.ts:[2m439:24[22m[39m
    [90m437|[39m         ignoreNewSafeImports: { origImports: new Set(), protectedIds: …
    [90m438|[39m       })[33m;[39m
    [90m439|[39m       [34mexpect[39m(skel)[33m.[39mnot[33m.[39m[34mtoBe[39m(rSkel)[33m;[39m
    [90m   |[39m                        [31m^[39m
    [90m440|[39m     }[33m;[39m
    [90m441|[39m     [34massertRustBlocked[39m([32m'fn wipe(p: &mut i32) { (*p) = 0; }'[39m)[33m;[39m
[90m [2m❯[22m tests/v0125-deepwater-fixes.test.ts:[2m455:5[22m[39m

[31m[2m⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯[1/2]⎯[22m[39m

[41m[1m FAIL [22m[49m tests/v062-monorepo-paths.test.ts[2m > [22mv0.6.2 Monorepo subdirectory unified Git path normalization (M1-M5)[2m > [22m[M1] [M2] [M3] [M5] locks blind-probe regression guards (leading wildcard sibling block, untracked sibling risk, post-merge rename, relPrefix/dot-slice polish)
[31m[1mSpecRuleError[22m: WORKTREE_WRITE_SET_CONFLICT: "tests/merged-fee.test.mjs" overlaps active change "mono-blind-regressions#wild" ("**/helper.mjs")[39m
[36m [2m❯[22m createChangeWorktree src/core/worktree-manager/lifecycle.ts:[2m113:11[22m[39m
    [90m111|[39m       .map((c) => `"${c.globA}" overlaps active change "${c.otherChang…
    [90m112|[39m       [33m.[39m[34mjoin[39m([32m'; '[39m)[33m;[39m
    [90m113|[39m     [35mthrow[39m [35mnew[39m [33mSpecRuleError[39m(
    [90m   |[39m           [31m^[39m
    [90m114|[39m       [32m'WORKTREE_WRITE_SET_CONFLICT'[39m[33m,[39m
    [90m115|[39m       [32m`WORKTREE_WRITE_SET_CONFLICT: [39m[36m${[39mdetail[36m}[39m[32m`[39m
[90m [2m❯[22m tests/v062-monorepo-paths.test.ts:[2m577:17[22m[39m

[31m[2m⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯[2/2]⎯[22m[39m


[2m Test Files [22m [1m[31m2 failed[39m[22m[2m | [22m[1m[32m101 passed[39m[22m[90m (103)[39m
[2m      Tests [22m [1m[31m2 failed[39m[22m[2m | [22m[1m[32m514 passed[39m[22m[2m | [22m[33m5 skipped[39m[90m (521)[39m
[2m   Start at [22m 13:45:51
[2m   Duration [22m 139.22s[2m (tests 98%, import 1%)[22m
```
- **Lint** (`npm run typecheck`): **PASS** (exit 0, 4853ms)
```text
> specrule@0.13.0 typecheck
> tsc --noEmit
```
- **Build** (`npm run build`): **PASS** (exit 0, 6320ms)
```text
> specrule@0.13.0 build
> tsc -p tsconfig.json
```

<!-- Machine-parsed section: keep headings and PASS/FAIL labels in English -->
### Verification Run — 2026-12-28T05:52:42.947Z
- Spec Validation: PASS (0 issue(s))
- Workspace Fingerprint: `532303232192e500`
- **Test** (`npm test`): **PASS** (exit 0, 145760ms)
```text
     [33m[2m✓[22m[39m [S1] allows managed-block writes inside repos under symlinked OS/workspace ancestor dirs while still blocking in-repo deep symlinks[33m 2202[2mms[22m[39m
     [33m[2m✓[22m[39m [S2] allows trusted-base targeted RED specialization (cargo/vitest/pytest/go) with shell:false while blocking untrusted repos and injection/config flags[33m 6164[2mms[22m[39m
     [33m[2m✓[22m[39m [S3] tolerates benign additive top-level helpers (TS/Rust) and new describe blocks after RED while strictly blocking shadowing, hooks, and wrappers[33m 9529[2mms[22m[39m
     [33m[2m✓[22m[39m [S4] recognizes Chinese quick micro-spec scenario headings (`#### 场景 [S1]:`) without false MISSING_SCENARIO warnings[33m 4797[2mms[22m[39m
     [33m[2m✓[22m[39m [S5] echoes --allow-no-red waiver in STRICT PROBE_EVIDENCE_REQUIRED Next command hint without prematurely persisting waiver[33m 10008[2mms[22m[39m
     [33m[2m✓[22m[39m [S1] [S2] [S3] [S4] [S5] locks all 17 blind-probe regressions (decoy .git, out-of-boundary root, symlinked vitest RCE, Go ./... wildcard, describe default-arg / Python globals / Go init / TS return-type helper, Chinese duplicate/traceability, and shell-safe waiver echo)[33m 5765[2mms[22m[39m
 [32m✓[39m tests/verify-and-diff.test.ts [2m([22m[2m6 tests[22m[2m)[22m[33m 20104[2mms[22m[39m
   [32m✓[39m diff preview, content-tree fingerprinting & deterministic verifier [2m(6)[22m
     [33m[2m✓[22m[39m executes verification commands, rejects zero-command runs, and enforces streaming hang detection + CPU liveness + maxTimeoutMs[33m 15770[2mms[22m[39m
     [33m[2m✓[22m[39m content-tree fingerprint survives git add, git commit, and tasks.md checkoff, yet catches Chinese filename, spec, config, and non-Git edits[33m 4054[2mms[22m[39m

[2m Test Files [22m [1m[32m103 passed[39m[22m[90m (103)[39m
[2m      Tests [22m [1m[32m516 passed[39m[22m[2m | [22m[33m5 skipped[39m[90m (521)[39m
[2m   Start at [22m 13:50:13
[2m   Duration [22m 138.55s[2m (tests 98%, import 1%)[22m
```
- **Lint** (`npm run typecheck`): **PASS** (exit 0, 4895ms)
```text
> specrule@0.13.0 typecheck
> tsc --noEmit
```
- **Build** (`npm run build`): **PASS** (exit 0, 6083ms)
```text
> specrule@0.13.0 build
> tsc -p tsconfig.json
```

### Adversarial Probe Receipt — 2026-12-28T05:54:00.606Z
- Code Fingerprint: `532303232192e500` (unchanged before/after probe)
- Probe Hash: `0a1557f82146795b` | Cases: 4 | Assertions: 11 | Result: **FAIL** (exit 1, 3724ms)
- Files: specrule/changes/v0131-w5-risk-radar-merger-worktree-audit/.probes/__sr_probe_adversarial.test.ts
```text
[36m [2m❯[22m specrule/changes/v0131-w5-risk-radar-merger-worktree-audit/.probes/__sr_probe_adversarial.test.ts:[2m111:75[22m[39m
    [90m109|[39m       [32m'// #[should_panic]\n#[test]\nfn t_s1() {}\n'[39m
    [90m110|[39m     )[33m;[39m
    [90m111|[39m     expect(() => staticAuditProbeFiles(tmp, cDir, ['.probes/__sr_p.rs'…
    [90m   |[39m                                                                           [31m^[39m
    [90m112|[39m   })[33m;[39m
    [90m113|[39m })[33m;[39m

[31m[2m⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯[2/2]⎯[22m[39m


[2m Test Files [22m [1m[31m1 failed[39m[22m[90m (1)[39m
[2m      Tests [22m [1m[31m2 failed[39m[22m[2m | [22m[1m[32m2 passed[39m[22m[90m (4)[39m
[2m   Start at [22m 13:53:57
[2m   Duration [22m 2.52s[2m (import 61%, transform 37%, tests 2%)[22m
```

### Adversarial Probe Receipt — 2026-12-28T05:56:29.517Z
- Code Fingerprint: `2cd65b59b6e5692b` (unchanged before/after probe)
- Probe Hash: `246c1251087981fd` | Cases: 4 | Assertions: 11 | Result: **PASS** (exit 0, 1897ms)
- Files: specrule/changes/v0131-w5-risk-radar-merger-worktree-audit/.probes/__sr_probe_adversarial.test.ts
```text
[1m[30m[46m RUN [49m[39m[22m [36mv5.1.2 [39m[90mF:/ZcodeProject/SpecRule[39m

 [32m✓[39m specrule/changes/v0131-w5-risk-radar-merger-worktree-audit/.probes/__sr_probe_adversarial.test.ts [2m([22m[2m4 tests[22m[2m)[22m[32m 52[2mms[22m[39m

[2m Test Files [22m [1m[32m1 passed[39m[22m[90m (1)[39m
[2m      Tests [22m [1m[32m4 passed[39m[22m[90m (4)[39m
[2m   Start at [22m 13:56:28
[2m   Duration [22m 591ms[2m (transform 44%, import 42%, tests 13%, worker 1%)[22m
```

<!-- Machine-parsed section: keep headings and PASS/FAIL labels in English -->
### Verification Run — 2026-12-28T05:59:26.837Z
- Spec Validation: PASS (0 issue(s))
- Workspace Fingerprint: `2cd65b59b6e5692b`
- **Test** (`npm test`): **PASS** (exit 0, 143361ms)
```text
     [33m[2m✓[22m[39m [S1] allows managed-block writes inside repos under symlinked OS/workspace ancestor dirs while still blocking in-repo deep symlinks[33m 1825[2mms[22m[39m
     [33m[2m✓[22m[39m [S2] allows trusted-base targeted RED specialization (cargo/vitest/pytest/go) with shell:false while blocking untrusted repos and injection/config flags[33m 5365[2mms[22m[39m
     [33m[2m✓[22m[39m [S3] tolerates benign additive top-level helpers (TS/Rust) and new describe blocks after RED while strictly blocking shadowing, hooks, and wrappers[33m 9946[2mms[22m[39m
     [33m[2m✓[22m[39m [S4] recognizes Chinese quick micro-spec scenario headings (`#### 场景 [S1]:`) without false MISSING_SCENARIO warnings[33m 3558[2mms[22m[39m
     [33m[2m✓[22m[39m [S5] echoes --allow-no-red waiver in STRICT PROBE_EVIDENCE_REQUIRED Next command hint without prematurely persisting waiver[33m 9645[2mms[22m[39m
     [33m[2m✓[22m[39m [S1] [S2] [S3] [S4] [S5] locks all 17 blind-probe regressions (decoy .git, out-of-boundary root, symlinked vitest RCE, Go ./... wildcard, describe default-arg / Python globals / Go init / TS return-type helper, Chinese duplicate/traceability, and shell-safe waiver echo)[33m 5996[2mms[22m[39m
 [32m✓[39m tests/verify-and-diff.test.ts [2m([22m[2m6 tests[22m[2m)[22m[33m 20042[2mms[22m[39m
   [32m✓[39m diff preview, content-tree fingerprinting & deterministic verifier [2m(6)[22m
     [33m[2m✓[22m[39m executes verification commands, rejects zero-command runs, and enforces streaming hang detection + CPU liveness + maxTimeoutMs[33m 15492[2mms[22m[39m
     [33m[2m✓[22m[39m content-tree fingerprint survives git add, git commit, and tasks.md checkoff, yet catches Chinese filename, spec, config, and non-Git edits[33m 4299[2mms[22m[39m

[2m Test Files [22m [1m[32m103 passed[39m[22m[90m (103)[39m
[2m      Tests [22m [1m[32m516 passed[39m[22m[2m | [22m[33m5 skipped[39m[90m (521)[39m
[2m   Start at [22m 13:57:00
[2m   Duration [22m 135.68s[2m (tests 98%, import 1%, transform 1%)[22m
```
- **Lint** (`npm run typecheck`): **PASS** (exit 0, 4910ms)
```text
> specrule@0.13.0 typecheck
> tsc --noEmit
```
- **Build** (`npm run build`): **PASS** (exit 0, 5953ms)
```text
> specrule@0.13.0 build
> tsc -p tsconfig.json
```

<!-- SPECRULE:REVIEW:START -->
### Two-Stage Review Record — 2026-12-28T05:59:30.777Z
- Workspace Fingerprint: `2cd65b59b6e5692b`
- Artifacts Fingerprint: `129bacea2a1982d8`
- Review Tier: `strict` (computed: `strict`, reviewer: `subagent`)
- Stage 1 Spec Compliance: PASS
- Stage 2 Code Quality: PASS
- Notes: Wave 5 comment-stripped fail-closed risk scanning, symlink-safe radar/guardrails, lossless delta merger, DP worktree glob overlap (incl. blind-probe dotted-dir fix), doctor semantic/symlink preflight & probe anti-cheat hardening verified across 103 suites
<!-- SPECRULE:REVIEW:END -->
