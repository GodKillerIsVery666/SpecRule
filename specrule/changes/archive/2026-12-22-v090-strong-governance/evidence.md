# Verification Evidence: v090-strong-governance

<!-- Machine-parsed section: keep headings and PASS/FAIL labels in English -->
### Verification Run — 2026-12-22T12:55:00.896Z
- Spec Validation: FAIL (3 issue(s))
- Workspace Fingerprint: `ca80ea0c8bf42d8d`
- **Test** (`npm test`): **FAIL** (exit 1, 112884ms)
```text
[36m [2m❯[22m tests/v070-cross-model-polish.test.ts:[2m195:7[22m[39m
    [90m193|[39m     [34mexpect[39m(
    [90m194|[39m       parseSafeTargetedRedCommand(dir, 'python -m unittest tests.test_…
    [90m195|[39m     )[33m.[39m[34mtoBeNull[39m()[33m;[39m
    [90m   |[39m       [31m^[39m
    [90m196|[39m     [34mexpect[39m(
    [90m197|[39m       parseSafeTargetedRedCommand(dir, 'python -m unittest tests.test_…

[31m[2m⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯[1/1]⎯[22m[39m


[2m Test Files [22m [1m[31m1 failed[39m[22m[2m | [22m[1m[32m52 passed[39m[22m[90m (53)[39m
[2m      Tests [22m [1m[31m1 failed[39m[22m[2m | [22m[1m[32m280 passed[39m[22m[2m | [22m[33m2 skipped[39m[90m (283)[39m
[2m   Start at [22m 20:53:08
[2m   Duration [22m 104.47s[2m (tests 99%, import 1%)[22m
```
- **Lint** (`npm run typecheck`): **PASS** (exit 0, 3411ms)
```text
> specrule@0.9.0 typecheck
> tsc --noEmit
```
- **Build** (`npm run build`): **PASS** (exit 0, 4359ms)
```text
> specrule@0.9.0 build
> tsc -p tsconfig.json
```

<!-- Machine-parsed section: keep headings and PASS/FAIL labels in English -->
### Verification Run — 2026-12-22T12:57:35.183Z
- Spec Validation: PASS (0 issue(s))
- Workspace Fingerprint: `13d7c2332f583b8c`
- **Test** (`npm test`): **PASS** (exit 0, 97506ms)
```text
     [33m[2m✓[22m[39m [M2] excludes subdir specrule & dist from review brief while keeping src/dist and auditing sibling-package strict risk[33m 8297[2mms[22m[39m
     [33m[2m✓[22m[39m [M3] computes Diff-to-Test accurately for merged, uncommitted, renamed, and non-ASCII test files without false DELETED[33m 13199[2mms[22m[39m
     [33m[2m✓[22m[39m [M4] snapshots only dirty subdir tests at RED and fails closed on relative slice path or corrupt primary metadata[33m 5437[2mms[22m[39m
     [33m[2m✓[22m[39m [M5] binds contractTests cleanly on archive, prunes dead worktreeSlices, and preserves legacy prefixed contract compatibility[33m 14098[2mms[22m[39m
     [33m[2m✓[22m[39m [M1] [M2] [M3] [M5] locks blind-probe regression guards (leading wildcard sibling block, untracked sibling risk, post-merge rename, relPrefix/dot-slice polish)[33m 10122[2mms[22m[39m
     [33m[2m✓[22m[39m [R1] [R2] [R3] prevents long-path stat .specrule.yaml leaks, binds trace-mapped contractTests after committed-RED slice merge, and scopes committed RED snapshots[33m 7280[2mms[22m[39m
 [32m✓[39m tests/verify-and-diff.test.ts [2m([22m[2m6 tests[22m[2m)[22m[33m 19207[2mms[22m[39m
   [32m✓[39m diff preview, content-tree fingerprinting & deterministic verifier [2m(6)[22m
     [33m[2m✓[22m[39m executes verification commands, rejects zero-command runs, and enforces streaming hang detection + CPU liveness + maxTimeoutMs[33m 14993[2mms[22m[39m
     [33m[2m✓[22m[39m content-tree fingerprint survives git add, git commit, and tasks.md checkoff, yet catches Chinese filename, spec, config, and non-Git edits[33m 3908[2mms[22m[39m

[2m Test Files [22m [1m[32m53 passed[39m[22m[90m (53)[39m
[2m      Tests [22m [1m[32m281 passed[39m[22m[2m | [22m[33m2 skipped[39m[90m (283)[39m
[2m   Start at [22m 20:55:55
[2m   Duration [22m 92.88s[2m (tests 99%, import 1%)[22m
```
- **Lint** (`npm run typecheck`): **PASS** (exit 0, 2821ms)
```text
> specrule@0.9.0 typecheck
> tsc --noEmit
```
- **Build** (`npm run build`): **PASS** (exit 0, 3553ms)
```text
> specrule@0.9.0 build
> tsc -p tsconfig.json
```

### Adversarial Probe Receipt — 2026-12-22T13:03:07.457Z
- Code Fingerprint: `13d7c2332f583b8c` (unchanged before/after probe)
- Probe Hash: `1744cb2aeaa0aad6` | Cases: 4 | Assertions: 12 | Result: **FAIL** (exit 1, 5401ms)
- Files: specrule/changes/v090-strong-governance/.probes/__sr_probe_adversarial.test.ts
```text
[36m [2m❯[22m specrule/changes/v090-strong-governance/.probes/__sr_probe_adversarial.test.ts:[2m123:20[22m[39m
    [90m121|[39m     [35mconst[39m res [33m=[39m [34mcheckForbidGuardrails[39m(repo[33m,[39m [[32m'src/app.mjs'[39m])[33m;[39m
    [90m122|[39m
    [90m123|[39m     [34mexpect[39m(res[33m.[39mok)[33m.[39m[34mtoBe[39m([35mfalse[39m)[33m;[39m
    [90m   |[39m                    [31m^[39m
    [90m124|[39m     [34mexpect[39m(
    [90m125|[39m       res.violations.some((v) => v.code === 'FORBID_RULE_TAMPER' || v.…

[31m[2m⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯[4/4]⎯[22m[39m


[2m Test Files [22m [1m[31m1 failed[39m[22m[90m (1)[39m
[2m      Tests [22m [1m[31m4 failed[39m[22m[90m (4)[39m
[2m   Start at [22m 21:03:03
[2m   Duration [22m 3.87s[2m (tests 47%, import 31%, transform 21%)[22m
```

### Adversarial Probe Receipt — 2026-12-22T13:06:54.646Z
- Code Fingerprint: `a93819f9e1bae60c` (unchanged before/after probe)
- Probe Hash: `1744cb2aeaa0aad6` | Cases: 4 | Assertions: 12 | Result: **PASS** (exit 0, 3017ms)
- Files: specrule/changes/v090-strong-governance/.probes/__sr_probe_adversarial.test.ts
```text
[1m[30m[46m RUN [49m[39m[22m [36mv5.1.2 [39m[90mF:/ZcodeProject/SpecRule[39m

 [32m✓[39m specrule/changes/v090-strong-governance/.probes/__sr_probe_adversarial.test.ts [2m([22m[2m4 tests[22m[2m)[22m[33m 872[2mms[22m[39m
   [32m✓[39m v090-strong-governance blind adversarial probe [2m(4)[22m
     [33m[2m✓[22m[39m [S3] [Invariant] detects baseline unscoped specrule-forbid tampered into invalid scope[33m 761[2mms[22m[39m

[2m Test Files [22m [1m[32m1 passed[39m[22m[90m (1)[39m
[2m      Tests [22m [1m[32m4 passed[39m[22m[90m (4)[39m
[2m   Start at [22m 21:06:52
[2m   Duration [22m 1.63s[2m (tests 62%, import 20%, transform 18%)[22m
```

<!-- Machine-parsed section: keep headings and PASS/FAIL labels in English -->
### Verification Run — 2026-12-22T13:09:20.668Z
- Spec Validation: PASS (0 issue(s))
- Workspace Fingerprint: `a93819f9e1bae60c`
- **Test** (`npm test`): **PASS** (exit 0, 115077ms)
```text
     [33m[2m✓[22m[39m [M3] computes Diff-to-Test accurately for merged, uncommitted, renamed, and non-ASCII test files without false DELETED[33m 12917[2mms[22m[39m
     [33m[2m✓[22m[39m [M4] snapshots only dirty subdir tests at RED and fails closed on relative slice path or corrupt primary metadata[33m 6955[2mms[22m[39m
     [33m[2m✓[22m[39m [M5] binds contractTests cleanly on archive, prunes dead worktreeSlices, and preserves legacy prefixed contract compatibility[33m 16518[2mms[22m[39m
     [33m[2m✓[22m[39m [M1] [M2] [M3] [M5] locks blind-probe regression guards (leading wildcard sibling block, untracked sibling risk, post-merge rename, relPrefix/dot-slice polish)[33m 13318[2mms[22m[39m
     [33m[2m✓[22m[39m [R1] [R2] [R3] prevents long-path stat .specrule.yaml leaks, binds trace-mapped contractTests after committed-RED slice merge, and scopes committed RED snapshots[33m 8951[2mms[22m[39m
 [32m✓[39m tests/verify-and-diff.test.ts [2m([22m[2m6 tests[22m[2m)[22m[33m 19847[2mms[22m[39m
   [32m✓[39m diff preview, content-tree fingerprinting & deterministic verifier [2m(6)[22m
     [33m[2m✓[22m[39m previews Delta Spec merge diffs against existing living specs without mutating files[33m 305[2mms[22m[39m
     [33m[2m✓[22m[39m executes verification commands, rejects zero-command runs, and enforces streaming hang detection + CPU liveness + maxTimeoutMs[33m 15020[2mms[22m[39m
     [33m[2m✓[22m[39m content-tree fingerprint survives git add, git commit, and tasks.md checkoff, yet catches Chinese filename, spec, config, and non-Git edits[33m 4448[2mms[22m[39m

[2m Test Files [22m [1m[32m53 passed[39m[22m[90m (53)[39m
[2m      Tests [22m [1m[32m281 passed[39m[22m[2m | [22m[33m2 skipped[39m[90m (283)[39m
[2m   Start at [22m 21:07:23
[2m   Duration [22m 108.08s[2m (tests 99%, import 1%)[22m
```
- **Lint** (`npm run typecheck`): **PASS** (exit 0, 3943ms)
```text
> specrule@0.9.0 typecheck
> tsc --noEmit
```
- **Build** (`npm run build`): **PASS** (exit 0, 4838ms)
```text
> specrule@0.9.0 build
> tsc -p tsconfig.json
```

<!-- SPECRULE:REVIEW:START -->
### Two-Stage Review Record — 2026-12-22T13:09:23.865Z
- Workspace Fingerprint: `a93819f9e1bae60c`
- Artifacts Fingerprint: `6c0f44309eb0ed59`
- Review Tier: `strict` (computed: `strict`, reviewer: `subagent`)
- Stage 1 Spec Compliance: PASS
- Stage 2 Code Quality: PASS
- Notes: Verified STRICT change (11 prod file(s), probe 4 cases / 12 assertions PASS). [RED waived: RED recorded at 1b58a11fe411646d before implementation; [S1] only added cross-platform stubBin PATH for host lacking go binary without weakening any assertion]
<!-- SPECRULE:REVIEW:END -->
