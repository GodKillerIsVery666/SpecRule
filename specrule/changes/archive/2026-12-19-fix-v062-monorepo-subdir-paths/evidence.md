# Verification Evidence: fix-v062-monorepo-subdir-paths

<!-- Machine-parsed section: keep headings and PASS/FAIL labels in English -->
### Verification Run — 2026-12-19T07:05:04.101Z
- Spec Validation: PASS (0 issue(s))
- Workspace Fingerprint: `4fce37f959bed218`
- **Test** (`npm test`): **PASS** (exit 0, 62842ms)
```text
     [33m[2m✓[22m[39m [W4] merges clean committed worktree branches, rejects dirty worktrees, and aborts merge conflicts cleanly[33m 11907[2mms[22m[39m
     [33m[2m✓[22m[39m [W5] refuses removing a dirty worktree without --force and never creates a root .specrule/ directory[33m 3432[2mms[22m[39m
     [33m[2m✓[22m[39m [S1] syncs local-path and read-only Git spec stores into specrule/.stores/ + specrule/stores.lock without polluting codeFingerprint[33m 2221[2mms[22m[39m
     [33m[2m✓[22m[39m [S2] injects synced external store invariants under store:<name>/ into spec-index.json, context, and new[33m 1467[2mms[22m[39m
     [33m[2m✓[22m[39m [S3] fails closed on uncached update store pull failure while degrading softly on offline context consumption unless storesOnMissing=error[33m 2326[2mms[22m[39m
     [33m[2m✓[22m[39m [S4] reports store health in doctor and rejects illegal path-traversal store names[33m 1625[2mms[22m[39m
     [33m[2m✓[22m[39m [W2] supports --slice end-to-end lifecycle (create/list/status/merge/remove) with isolated slice touchGlobs[33m 7873[2mms[22m[39m
     [33m[2m✓[22m[39m [W4] refuses merging into dirty primary worktree or existing MERGE_HEAD without destroying user merge state[33m 4654[2mms[22m[39m
     [33m[2m✓[22m[39m [W1] detects cross-segment wildcard overlap (src/*/a.ts vs src/b/*.ts) without false negative[33m 1501[2mms[22m[39m
     [33m[2m✓[22m[39m [S1] cleans up stale .stores, stores.lock, and spec-index store:* entries when stores are removed, and handles missing store name safely[33m 1555[2mms[22m[39m

[2m Test Files [22m [1m[32m26 passed[39m[22m[90m (26)[39m
[2m      Tests [22m [1m[32m144 passed[39m[22m[90m (144)[39m
[2m   Start at [22m 15:03:59
[2m   Duration [22m 59.57s[2m (tests 99%, import 1%)[22m
```
- **Lint** (`npm run typecheck`): **PASS** (exit 0, 2375ms)
```text
> specrule@0.6.2 typecheck
> tsc --noEmit
```
- **Build** (`npm run build`): **PASS** (exit 0, 2794ms)
```text
> specrule@0.6.2 build
> tsc -p tsconfig.json
```

### Adversarial Probe Receipt — 2026-12-19T07:10:49.077Z
- Code Fingerprint: `4fce37f959bed218` (unchanged before/after probe)
- Probe Hash: `d59c5a71957527c1` | Cases: 4 | Assertions: 11 | Result: **FAIL** (exit 1, 7427ms)
- Files: specrule/changes/fix-v062-monorepo-subdir-paths/.probes/__sr_probe_adversarial.test.ts
```text
[36m [2m❯[22m specrule/changes/fix-v062-monorepo-subdir-paths/.probes/__sr_probe_adversarial.test.ts:[2m115:36[22m[39m
    [90m113|[39m     const meta = readChangeMetadata(path.join(ledger, 'specrule', 'cha…
    [90m114|[39m     [35mconst[39m audit [33m=[39m [34mcomputeDiffToTestAudit[39m(ledger[33m,[39m meta[33m.[39mmergedCommits)[33m;[39m
    [90m115|[39m     [34mexpect[39m(audit[33m.[39mdeletedTestFiles)[33m.[39m[34mtoEqual[39m([])[33m;[39m
    [90m   |[39m                                    [31m^[39m
    [90m116|[39m     [34mexpect[39m(audit[33m.[39maddedTestCases)[33m.[39m[34mtoBe[39m([34m2[39m)[33m;[39m
    [90m117|[39m     expect(audit.shrunkTestFiles).toEqual([{ file: 'tests/legacy-v2.te…

[31m[2m⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯[3/3]⎯[22m[39m


[2m Test Files [22m [1m[31m1 failed[39m[22m[90m (1)[39m
[2m      Tests [22m [1m[31m3 failed[39m[22m[2m | [22m[1m[32m1 passed[39m[22m[90m (4)[39m
[2m   Start at [22m 15:10:42
[2m   Duration [22m 6.48s[2m (tests 90%, import 6%, transform 4%)[22m
```

### Adversarial Probe Receipt — 2026-12-19T07:13:52.043Z
- Code Fingerprint: `bed3e15a5997d471` (unchanged before/after probe)
- Probe Hash: `d59c5a71957527c1` | Cases: 4 | Assertions: 11 | Result: **FAIL** (exit 1, 7119ms)
- Files: specrule/changes/fix-v062-monorepo-subdir-paths/.probes/__sr_probe_adversarial.test.ts
```text
[36m [2m❯[22m specrule/changes/fix-v062-monorepo-subdir-paths/.probes/__sr_probe_adversarial.test.ts:[2m116:34[22m[39m
    [90m114|[39m     [35mconst[39m audit [33m=[39m [34mcomputeDiffToTestAudit[39m(ledger[33m,[39m meta[33m.[39mmergedCommits)[33m;[39m
    [90m115|[39m     [34mexpect[39m(audit[33m.[39mdeletedTestFiles)[33m.[39m[34mtoEqual[39m([])[33m;[39m
    [90m116|[39m     [34mexpect[39m(audit[33m.[39maddedTestCases)[33m.[39m[34mtoBe[39m([34m2[39m)[33m;[39m
    [90m   |[39m                                  [31m^[39m
    [90m117|[39m     expect(audit.shrunkTestFiles).toEqual([{ file: 'tests/legacy-v2.te…
    [90m118|[39m   })[33m;[39m

[31m[2m⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯[1/1]⎯[22m[39m


[2m Test Files [22m [1m[31m1 failed[39m[22m[90m (1)[39m
[2m      Tests [22m [1m[31m1 failed[39m[22m[2m | [22m[1m[32m3 passed[39m[22m[90m (4)[39m
[2m   Start at [22m 15:13:45
[2m   Duration [22m 6.21s[2m (tests 95%, import 3%, transform 2%)[22m
```

### Adversarial Probe Receipt — 2026-12-19T07:16:38.157Z
- Code Fingerprint: `bed3e15a5997d471` (unchanged before/after probe)
- Probe Hash: `faf54f5517c2d63d` | Cases: 4 | Assertions: 11 | Result: **PASS** (exit 0, 6835ms)
- Files: specrule/changes/fix-v062-monorepo-subdir-paths/.probes/__sr_probe_adversarial.test.ts
```text
[1m[30m[46m RUN [49m[39m[22m [36mv5.1.2 [39m[90mF:/ZcodeProject/SpecRule[39m

 [32m✓[39m specrule/changes/fix-v062-monorepo-subdir-paths/.probes/__sr_probe_adversarial.test.ts [2m([22m[2m4 tests[22m[2m)[22m[33m 5614[2mms[22m[39m
   [32m✓[39m v0.6.2 Monorepo adversarial probes [2m(4)[22m
     [33m[2m✓[22m[39m [M1] blocks sibling-package out-of-bounds edit even with leading ** touchGlob[33m 1468[2mms[22m[39m
     [33m[2m✓[22m[39m [M2] [Invariant] audits untracked sibling auth file while preserving src/dist and nested relPrefix[33m 571[2mms[22m[39m
     [33m[2m✓[22m[39m [M3] handles workspace rename of merged test file (non-ASCII/space) without false DELETED or lost count[33m 2568[2mms[22m[39m
     [33m[2m✓[22m[39m [M4] [M5] enforces fail-closed linked worktree RED, selective slice pruning, and legacy prefixed contracts[33m 1005[2mms[22m[39m

[2m Test Files [22m [1m[32m1 passed[39m[22m[90m (1)[39m
[2m      Tests [22m [1m[32m4 passed[39m[22m[90m (4)[39m
[2m   Start at [22m 15:16:32
[2m   Duration [22m 5.90s[2m (tests 97%, import 1%, transform 1%)[22m
```

### Adversarial Probe Receipt — 2026-12-19T07:17:49.231Z
- Code Fingerprint: `89d2e21ae9550e7f` (unchanged before/after probe)
- Probe Hash: `faf54f5517c2d63d` | Cases: 4 | Assertions: 11 | Result: **PASS** (exit 0, 6957ms)
- Files: specrule/changes/fix-v062-monorepo-subdir-paths/.probes/__sr_probe_adversarial.test.ts
```text
[1m[30m[46m RUN [49m[39m[22m [36mv5.1.2 [39m[90mF:/ZcodeProject/SpecRule[39m

 [32m✓[39m specrule/changes/fix-v062-monorepo-subdir-paths/.probes/__sr_probe_adversarial.test.ts [2m([22m[2m4 tests[22m[2m)[22m[33m 5846[2mms[22m[39m
   [32m✓[39m v0.6.2 Monorepo adversarial probes [2m(4)[22m
     [33m[2m✓[22m[39m [M1] blocks sibling-package out-of-bounds edit even with leading ** touchGlob[33m 1492[2mms[22m[39m
     [33m[2m✓[22m[39m [M2] [Invariant] audits untracked sibling auth file while preserving src/dist and nested relPrefix[33m 667[2mms[22m[39m
     [33m[2m✓[22m[39m [M3] handles workspace rename of merged test file (non-ASCII/space) without false DELETED or lost count[33m 2608[2mms[22m[39m
     [33m[2m✓[22m[39m [M4] [M5] enforces fail-closed linked worktree RED, selective slice pruning, and legacy prefixed contracts[33m 1076[2mms[22m[39m

[2m Test Files [22m [1m[32m1 passed[39m[22m[90m (1)[39m
[2m      Tests [22m [1m[32m4 passed[39m[22m[90m (4)[39m
[2m   Start at [22m 15:17:43
[2m   Duration [22m 6.09s[2m (tests 98%, import 1%, transform 1%)[22m
```

<!-- Machine-parsed section: keep headings and PASS/FAIL labels in English -->
### Verification Run — 2026-12-19T07:18:57.385Z
- Spec Validation: PASS (0 issue(s))
- Workspace Fingerprint: `89d2e21ae9550e7f`
- **Test** (`npm test`): **FAIL** (exit 1, 63032ms)
```text
    [90m543|[39m       .map((c) => `"${c.globA}" overlaps active change "${c.otherChang…
    [90m544|[39m       [33m.[39m[34mjoin[39m([32m'; '[39m)[33m;[39m
    [90m545|[39m     [35mthrow[39m [35mnew[39m [33mSpecRuleError[39m(
    [90m   |[39m           [31m^[39m
    [90m546|[39m       [32m'WORKTREE_WRITE_SET_CONFLICT'[39m[33m,[39m
    [90m547|[39m       [32m`WORKTREE_WRITE_SET_CONFLICT: [39m[36m${[39mdetail[36m}[39m[32m`[39m
[90m [2m❯[22m tests/v062-monorepo-paths.test.ts:[2m572:17[22m[39m

[31m[2m⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯[1/1]⎯[22m[39m


[2m Test Files [22m [1m[31m1 failed[39m[22m[2m | [22m[1m[32m25 passed[39m[22m[90m (26)[39m
[2m      Tests [22m [1m[31m1 failed[39m[22m[2m | [22m[1m[32m144 passed[39m[22m[90m (145)[39m
[2m   Start at [22m 15:17:52
[2m   Duration [22m 59.92s[2m (tests 99%, import 1%, transform 1%)[22m
```
- **Lint** (`npm run typecheck`): **PASS** (exit 0, 2175ms)
```text
> specrule@0.6.2 typecheck
> tsc --noEmit
```
- **Build** (`npm run build`): **PASS** (exit 0, 2749ms)
```text
> specrule@0.6.2 build
> tsc -p tsconfig.json
```

### Adversarial Probe Receipt — 2026-12-19T07:19:49.750Z
- Code Fingerprint: `c5f65da8229ab4cc` (unchanged before/after probe)
- Probe Hash: `faf54f5517c2d63d` | Cases: 4 | Assertions: 11 | Result: **PASS** (exit 0, 7271ms)
- Files: specrule/changes/fix-v062-monorepo-subdir-paths/.probes/__sr_probe_adversarial.test.ts
```text
[1m[30m[46m RUN [49m[39m[22m [36mv5.1.2 [39m[90mF:/ZcodeProject/SpecRule[39m

 [32m✓[39m specrule/changes/fix-v062-monorepo-subdir-paths/.probes/__sr_probe_adversarial.test.ts [2m([22m[2m4 tests[22m[2m)[22m[33m 6010[2mms[22m[39m
   [32m✓[39m v0.6.2 Monorepo adversarial probes [2m(4)[22m
     [33m[2m✓[22m[39m [M1] blocks sibling-package out-of-bounds edit even with leading ** touchGlob[33m 1539[2mms[22m[39m
     [33m[2m✓[22m[39m [M2] [Invariant] audits untracked sibling auth file while preserving src/dist and nested relPrefix[33m 605[2mms[22m[39m
     [33m[2m✓[22m[39m [M3] handles workspace rename of merged test file (non-ASCII/space) without false DELETED or lost count[33m 2748[2mms[22m[39m
     [33m[2m✓[22m[39m [M4] [M5] enforces fail-closed linked worktree RED, selective slice pruning, and legacy prefixed contracts[33m 1115[2mms[22m[39m

[2m Test Files [22m [1m[32m1 passed[39m[22m[90m (1)[39m
[2m      Tests [22m [1m[32m4 passed[39m[22m[90m (4)[39m
[2m   Start at [22m 15:19:43
[2m   Duration [22m 6.29s[2m (tests 98%, import 1%, transform 1%)[22m
```

<!-- Machine-parsed section: keep headings and PASS/FAIL labels in English -->
### Verification Run — 2026-12-19T07:20:57.491Z
- Spec Validation: PASS (0 issue(s))
- Workspace Fingerprint: `c5f65da8229ab4cc`
- **Test** (`npm test`): **PASS** (exit 0, 62490ms)
```text
     [33m[2m✓[22m[39m [W4] merges clean committed worktree branches, rejects dirty worktrees, and aborts merge conflicts cleanly[33m 12166[2mms[22m[39m
     [33m[2m✓[22m[39m [W5] refuses removing a dirty worktree without --force and never creates a root .specrule/ directory[33m 3451[2mms[22m[39m
     [33m[2m✓[22m[39m [S1] syncs local-path and read-only Git spec stores into specrule/.stores/ + specrule/stores.lock without polluting codeFingerprint[33m 2269[2mms[22m[39m
     [33m[2m✓[22m[39m [S2] injects synced external store invariants under store:<name>/ into spec-index.json, context, and new[33m 1591[2mms[22m[39m
     [33m[2m✓[22m[39m [S3] fails closed on uncached update store pull failure while degrading softly on offline context consumption unless storesOnMissing=error[33m 2253[2mms[22m[39m
     [33m[2m✓[22m[39m [S4] reports store health in doctor and rejects illegal path-traversal store names[33m 1669[2mms[22m[39m
     [33m[2m✓[22m[39m [W2] supports --slice end-to-end lifecycle (create/list/status/merge/remove) with isolated slice touchGlobs[33m 7880[2mms[22m[39m
     [33m[2m✓[22m[39m [W4] refuses merging into dirty primary worktree or existing MERGE_HEAD without destroying user merge state[33m 4324[2mms[22m[39m
     [33m[2m✓[22m[39m [W1] detects cross-segment wildcard overlap (src/*/a.ts vs src/b/*.ts) without false negative[33m 1486[2mms[22m[39m
     [33m[2m✓[22m[39m [S1] cleans up stale .stores, stores.lock, and spec-index store:* entries when stores are removed, and handles missing store name safely[33m 1427[2mms[22m[39m

[2m Test Files [22m [1m[32m26 passed[39m[22m[90m (26)[39m
[2m      Tests [22m [1m[32m145 passed[39m[22m[90m (145)[39m
[2m   Start at [22m 15:19:53
[2m   Duration [22m 59.15s[2m (tests 99%, import 1%)[22m
```
- **Lint** (`npm run typecheck`): **PASS** (exit 0, 2345ms)
```text
> specrule@0.6.2 typecheck
> tsc --noEmit
```
- **Build** (`npm run build`): **PASS** (exit 0, 2707ms)
```text
> specrule@0.6.2 build
> tsc -p tsconfig.json
```

<!-- SPECRULE:REVIEW:START -->
### Two-Stage Review Record — 2026-12-19T07:20:59.101Z
- Workspace Fingerprint: `c5f65da8229ab4cc`
- Artifacts Fingerprint: `81f31a004e20b167`
- Review Tier: `strict` (computed: `strict`, reviewer: `subagent`)
- Stage 1 Spec Compliance: PASS
- Stage 2 Code Quality: PASS
- Notes: Verified STRICT change (8 prod file(s), probe 4 cases / 11 assertions PASS).
<!-- SPECRULE:REVIEW:END -->
