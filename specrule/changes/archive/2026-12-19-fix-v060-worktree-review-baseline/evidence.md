# Verification Evidence: fix-v060-worktree-review-baseline

<!-- Machine-parsed section: keep headings and PASS/FAIL labels in English -->
### Verification Run — 2026-12-19T00:00:19.175Z
- Spec Validation: PASS (0 issue(s))
- Workspace Fingerprint: `863e5cdbf5cd59c4`
- **Test** (`npm test`): **PASS** (exit 0, 57068ms)
```text
     [33m[2m✓[22m[39m [W4] merges clean committed worktree branches, rejects dirty worktrees, and aborts merge conflicts cleanly[33m 9814[2mms[22m[39m
     [33m[2m✓[22m[39m [W5] refuses removing a dirty worktree without --force and never creates a root .specrule/ directory[33m 3098[2mms[22m[39m
     [33m[2m✓[22m[39m [S1] syncs local-path and read-only Git spec stores into specrule/.stores/ + specrule/stores.lock without polluting codeFingerprint[33m 2401[2mms[22m[39m
     [33m[2m✓[22m[39m [S2] injects synced external store invariants under store:<name>/ into spec-index.json, context, and new[33m 1425[2mms[22m[39m
     [33m[2m✓[22m[39m [S3] fails closed on uncached update store pull failure while degrading softly on offline context consumption unless storesOnMissing=error[33m 2164[2mms[22m[39m
     [33m[2m✓[22m[39m [S4] reports store health in doctor and rejects illegal path-traversal store names[33m 1541[2mms[22m[39m
     [33m[2m✓[22m[39m [W2] supports --slice end-to-end lifecycle (create/list/status/merge/remove) with isolated slice touchGlobs[33m 7304[2mms[22m[39m
     [33m[2m✓[22m[39m [W4] refuses merging into dirty primary worktree or existing MERGE_HEAD without destroying user merge state[33m 4304[2mms[22m[39m
     [33m[2m✓[22m[39m [W1] detects cross-segment wildcard overlap (src/*/a.ts vs src/b/*.ts) without false negative[33m 1545[2mms[22m[39m
     [33m[2m✓[22m[39m [S1] cleans up stale .stores, stores.lock, and spec-index store:* entries when stores are removed, and handles missing store name safely[33m 1451[2mms[22m[39m

[2m Test Files [22m [1m[32m21 passed[39m[22m[90m (21)[39m
[2m      Tests [22m [1m[32m117 passed[39m[22m[90m (117)[39m
[2m   Start at [22m 07:59:20
[2m   Duration [22m 53.78s[2m (tests 97%, transform 2%, import 1%)[22m
```
- **Lint** (`npm run typecheck`): **PASS** (exit 0, 2240ms)
```text
> specrule@0.6.0 typecheck
> tsc --noEmit
```
- **Build** (`npm run build`): **PASS** (exit 0, 2876ms)
```text
> specrule@0.6.0 build
> tsc -p tsconfig.json
```

<!-- Machine-parsed section: keep headings and PASS/FAIL labels in English -->
### Verification Run — 2026-12-19T00:08:46.724Z
- Spec Validation: PASS (0 issue(s))
- Workspace Fingerprint: `3f4be1034a4c896a`
- **Test** (`npm test`): **FAIL** (exit 1, 57251ms)
```text
[36m [2m❯[22m tests/v060-worktree-postmerge.test.ts:[2m344:42[22m[39m
    [90m342|[39m     )[33m;[39m
    [90m343|[39m     [35mconst[39m audit [33m=[39m [34mcomputeDiffToTestAudit[39m(repo[33m,[39m meta[33m.[39mmergedCommits)[33m;[39m
    [90m344|[39m     [34mexpect[39m(audit[33m.[39mshrunkTestFiles[33m.[39mlength)[33m.[39m[34mtoBe[39m([34m1[39m)[33m;[39m
    [90m   |[39m                                          [31m^[39m
    [90m345|[39m     [34mexpect[39m(audit[33m.[39mshrunkTestFiles[[34m0[39m][33m?.[39mbefore)[33m.[39m[34mtoBe[39m([34m3[39m)[33m;[39m
    [90m346|[39m     [34mexpect[39m(audit[33m.[39mshrunkTestFiles[[34m0[39m][33m?.[39mafter)[33m.[39m[34mtoBe[39m([34m1[39m)[33m;[39m

[31m[2m⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯[1/1]⎯[22m[39m


[2m Test Files [22m [1m[31m1 failed[39m[22m[2m | [22m[1m[32m20 passed[39m[22m[90m (21)[39m
[2m      Tests [22m [1m[31m1 failed[39m[22m[2m | [22m[1m[32m118 passed[39m[22m[90m (119)[39m
[2m   Start at [22m 08:07:47
[2m   Duration [22m 54.06s[2m (tests 98%, import 1%, transform 1%)[22m
```
- **Lint** (`npm run typecheck`): **PASS** (exit 0, 2217ms)
```text
> specrule@0.6.0 typecheck
> tsc --noEmit
```
- **Build** (`npm run build`): **PASS** (exit 0, 2734ms)
```text
> specrule@0.6.0 build
> tsc -p tsconfig.json
```

<!-- Machine-parsed section: keep headings and PASS/FAIL labels in English -->
### Verification Run — 2026-12-19T00:10:08.631Z
- Spec Validation: PASS (0 issue(s))
- Workspace Fingerprint: `9fd5c58e6e7c8bf1`
- **Test** (`npm test`): **PASS** (exit 0, 56737ms)
```text
     [33m[2m✓[22m[39m [W4] merges clean committed worktree branches, rejects dirty worktrees, and aborts merge conflicts cleanly[33m 9725[2mms[22m[39m
     [33m[2m✓[22m[39m [W5] refuses removing a dirty worktree without --force and never creates a root .specrule/ directory[33m 3203[2mms[22m[39m
     [33m[2m✓[22m[39m [S1] syncs local-path and read-only Git spec stores into specrule/.stores/ + specrule/stores.lock without polluting codeFingerprint[33m 2286[2mms[22m[39m
     [33m[2m✓[22m[39m [S2] injects synced external store invariants under store:<name>/ into spec-index.json, context, and new[33m 1497[2mms[22m[39m
     [33m[2m✓[22m[39m [S3] fails closed on uncached update store pull failure while degrading softly on offline context consumption unless storesOnMissing=error[33m 2248[2mms[22m[39m
     [33m[2m✓[22m[39m [S4] reports store health in doctor and rejects illegal path-traversal store names[33m 1646[2mms[22m[39m
     [33m[2m✓[22m[39m [W2] supports --slice end-to-end lifecycle (create/list/status/merge/remove) with isolated slice touchGlobs[33m 7988[2mms[22m[39m
     [33m[2m✓[22m[39m [W4] refuses merging into dirty primary worktree or existing MERGE_HEAD without destroying user merge state[33m 4441[2mms[22m[39m
     [33m[2m✓[22m[39m [W1] detects cross-segment wildcard overlap (src/*/a.ts vs src/b/*.ts) without false negative[33m 1508[2mms[22m[39m
     [33m[2m✓[22m[39m [S1] cleans up stale .stores, stores.lock, and spec-index store:* entries when stores are removed, and handles missing store name safely[33m 1488[2mms[22m[39m

[2m Test Files [22m [1m[32m21 passed[39m[22m[90m (21)[39m
[2m      Tests [22m [1m[32m119 passed[39m[22m[90m (119)[39m
[2m   Start at [22m 08:09:10
[2m   Duration [22m 53.37s[2m (tests 99%, import 1%)[22m
```
- **Lint** (`npm run typecheck`): **PASS** (exit 0, 2290ms)
```text
> specrule@0.6.0 typecheck
> tsc --noEmit
```
- **Build** (`npm run build`): **PASS** (exit 0, 2626ms)
```text
> specrule@0.6.0 build
> tsc -p tsconfig.json
```

### Adversarial Probe Receipt — 2026-12-19T00:15:34.395Z
- Code Fingerprint: `9fd5c58e6e7c8bf1` (unchanged before/after probe)
- Probe Hash: `16657d5f476fad15` | Cases: 4 | Assertions: 10 | Result: **FAIL** (exit 1, 10540ms)
- Files: specrule/changes/fix-v060-worktree-review-baseline/.probes/__sr_probe_postmerge.test.ts
```text
[36m [2m❯[22m specrule/changes/fix-v060-worktree-review-baseline/.probes/__sr_probe_postmerge.test.ts:[2m77:24[22m[39m
    [90m 75|[39m     const idx = updateSpecIndex(repo, { changeId: 'chg-m2', capabiliti…
    [90m 76|[39m     [34mexpect[39m(plan[33m.[39mcomputedTier)[33m.[39m[34mtoBe[39m([32m'strict'[39m)[33m;[39m
    [90m 77|[39m     [34mexpect[39m(brief[33m.[39mtext)[33m.[39m[34mtoContain[39m([32m'eval(code)'[39m)[33m;[39m
    [90m   |[39m                        [31m^[39m
    [90m 78|[39m     expect(idx.capabilities['cap-a']?.paths).toContain('src/runner.ts'…
    [90m 79|[39m   })[33m;[39m

[31m[2m⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯[1/1]⎯[22m[39m


[2m Test Files [22m [1m[31m1 failed[39m[22m[90m (1)[39m
[2m      Tests [22m [1m[31m1 failed[39m[22m[2m | [22m[1m[32m3 passed[39m[22m[90m (4)[39m
[2m   Start at [22m 08:15:24
[2m   Duration [22m 9.58s[2m (tests 95%, import 3%, transform 2%)[22m
```

### Adversarial Probe Receipt — 2026-12-19T00:16:54.711Z
- Code Fingerprint: `ba78608caa213c3a` (unchanged before/after probe)
- Probe Hash: `16657d5f476fad15` | Cases: 4 | Assertions: 10 | Result: **PASS** (exit 0, 9701ms)
- Files: specrule/changes/fix-v060-worktree-review-baseline/.probes/__sr_probe_postmerge.test.ts
```text
[1m[30m[46m RUN [49m[39m[22m [36mv5.1.2 [39m[90mF:/ZcodeProject/SpecRule[39m

 [32m✓[39m specrule/changes/fix-v060-worktree-review-baseline/.probes/__sr_probe_postmerge.test.ts [2m([22m[2m4 tests[22m[2m)[22m[33m 8400[2mms[22m[39m
   [32m✓[39m Adversarial Probe: Post-Merge Worktree Review Baseline [2m(4)[22m
     [33m[2m✓[22m[39m [M1] pure rename into src/auth/escalated.ts inside worktree forces STRICT after merge --clean[33m 2108[2mms[22m[39m
     [33m[2m✓[22m[39m [M1] [M2] hunk line +++ b/tests/fake.test.ts cannot hijack risk scanner or drop diff from brief[33m 3047[2mms[22m[39m
     [33m[2m✓[22m[39m [M3] outdated worktree .specrule.yaml cannot clobber verifiedAt/redEvidence or resurrect dead slice[33m 2002[2mms[22m[39m
     [33m[2m✓[22m[39m [M4] reversed non-ancestor SHA pair, flag injection, and missing SHA are safely rejected[33m 1242[2mms[22m[39m

[2m Test Files [22m [1m[32m1 passed[39m[22m[90m (1)[39m
[2m      Tests [22m [1m[32m4 passed[39m[22m[90m (4)[39m
[2m   Start at [22m 08:16:45
[2m   Duration [22m 8.72s[2m (tests 98%, import 1%, transform 1%)[22m
```

<!-- Machine-parsed section: keep headings and PASS/FAIL labels in English -->
### Verification Run — 2026-12-19T00:18:09.030Z
- Spec Validation: PASS (0 issue(s))
- Workspace Fingerprint: `ba78608caa213c3a`
- **Test** (`npm test`): **PASS** (exit 0, 54325ms)
```text
     [33m[2m✓[22m[39m [W4] merges clean committed worktree branches, rejects dirty worktrees, and aborts merge conflicts cleanly[33m 9444[2mms[22m[39m
     [33m[2m✓[22m[39m [W5] refuses removing a dirty worktree without --force and never creates a root .specrule/ directory[33m 3039[2mms[22m[39m
     [33m[2m✓[22m[39m [S1] syncs local-path and read-only Git spec stores into specrule/.stores/ + specrule/stores.lock without polluting codeFingerprint[33m 2111[2mms[22m[39m
     [33m[2m✓[22m[39m [S2] injects synced external store invariants under store:<name>/ into spec-index.json, context, and new[33m 1438[2mms[22m[39m
     [33m[2m✓[22m[39m [S3] fails closed on uncached update store pull failure while degrading softly on offline context consumption unless storesOnMissing=error[33m 2189[2mms[22m[39m
     [33m[2m✓[22m[39m [S4] reports store health in doctor and rejects illegal path-traversal store names[33m 1640[2mms[22m[39m
     [33m[2m✓[22m[39m [W2] supports --slice end-to-end lifecycle (create/list/status/merge/remove) with isolated slice touchGlobs[33m 7567[2mms[22m[39m
     [33m[2m✓[22m[39m [W4] refuses merging into dirty primary worktree or existing MERGE_HEAD without destroying user merge state[33m 4172[2mms[22m[39m
     [33m[2m✓[22m[39m [W1] detects cross-segment wildcard overlap (src/*/a.ts vs src/b/*.ts) without false negative[33m 1556[2mms[22m[39m
     [33m[2m✓[22m[39m [S1] cleans up stale .stores, stores.lock, and spec-index store:* entries when stores are removed, and handles missing store name safely[33m 1436[2mms[22m[39m

[2m Test Files [22m [1m[32m21 passed[39m[22m[90m (21)[39m
[2m      Tests [22m [1m[32m119 passed[39m[22m[90m (119)[39m
[2m   Start at [22m 08:17:12
[2m   Duration [22m 51.38s[2m (tests 99%, import 1%)[22m
```
- **Lint** (`npm run typecheck`): **PASS** (exit 0, 2146ms)
```text
> specrule@0.6.0 typecheck
> tsc --noEmit
```
- **Build** (`npm run build`): **PASS** (exit 0, 2664ms)
```text
> specrule@0.6.0 build
> tsc -p tsconfig.json
```

<!-- SPECRULE:REVIEW:START -->
### Two-Stage Review Record — 2026-12-19T00:19:10.213Z
- Workspace Fingerprint: `ba78608caa213c3a`
- Artifacts Fingerprint: `1d83425835236f43`
- Review Tier: `strict` (computed: `strict`, reviewer: `subagent`)
- Stage 1 Spec Compliance: PASS
- Stage 2 Code Quality: PASS
- Notes: Verified STRICT change (10 prod file(s), probe 4 cases / 10 assertions PASS).
<!-- SPECRULE:REVIEW:END -->

<!-- Machine-parsed section: keep headings and PASS/FAIL labels in English -->
### Verification Run — 2026-12-19T00:19:08.666Z
- Spec Validation: PASS (0 issue(s))
- Workspace Fingerprint: `ba78608caa213c3a`
- **Test** (`npm test`): **PASS** (exit 0, 53233ms)
```text
     [33m[2m✓[22m[39m [W4] merges clean committed worktree branches, rejects dirty worktrees, and aborts merge conflicts cleanly[33m 9541[2mms[22m[39m
     [33m[2m✓[22m[39m [W5] refuses removing a dirty worktree without --force and never creates a root .specrule/ directory[33m 3052[2mms[22m[39m
     [33m[2m✓[22m[39m [S1] syncs local-path and read-only Git spec stores into specrule/.stores/ + specrule/stores.lock without polluting codeFingerprint[33m 2043[2mms[22m[39m
     [33m[2m✓[22m[39m [S2] injects synced external store invariants under store:<name>/ into spec-index.json, context, and new[33m 1441[2mms[22m[39m
     [33m[2m✓[22m[39m [S3] fails closed on uncached update store pull failure while degrading softly on offline context consumption unless storesOnMissing=error[33m 2229[2mms[22m[39m
     [33m[2m✓[22m[39m [S4] reports store health in doctor and rejects illegal path-traversal store names[33m 1567[2mms[22m[39m
     [33m[2m✓[22m[39m [W2] supports --slice end-to-end lifecycle (create/list/status/merge/remove) with isolated slice touchGlobs[33m 7289[2mms[22m[39m
     [33m[2m✓[22m[39m [W4] refuses merging into dirty primary worktree or existing MERGE_HEAD without destroying user merge state[33m 3704[2mms[22m[39m
     [33m[2m✓[22m[39m [W1] detects cross-segment wildcard overlap (src/*/a.ts vs src/b/*.ts) without false negative[33m 1272[2mms[22m[39m
     [33m[2m✓[22m[39m [S1] cleans up stale .stores, stores.lock, and spec-index store:* entries when stores are removed, and handles missing store name safely[33m 1278[2mms[22m[39m

[2m Test Files [22m [1m[32m21 passed[39m[22m[90m (21)[39m
[2m      Tests [22m [1m[32m119 passed[39m[22m[90m (119)[39m
[2m   Start at [22m 08:18:14
[2m   Duration [22m 49.89s[2m (tests 99%, import 1%)[22m
```
- **Lint** (`npm run typecheck`): **PASS** (exit 0, 1937ms)
```text
> specrule@0.6.0 typecheck
> tsc --noEmit
```
- **Build** (`npm run build`): **PASS** (exit 0, 2390ms)
```text
> specrule@0.6.0 build
> tsc -p tsconfig.json
```

