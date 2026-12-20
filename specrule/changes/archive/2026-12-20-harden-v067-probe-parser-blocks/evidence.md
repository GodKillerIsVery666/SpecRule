# Verification Evidence: harden-v067-probe-parser-blocks

<!-- Machine-parsed section: keep headings and PASS/FAIL labels in English -->
### Verification Run — 2026-12-20T12:08:14.198Z
- Spec Validation: PASS (0 issue(s))
- Workspace Fingerprint: `ca377412b3c15586`
- **Test** (`npm test`): **FAIL** (exit 1, 85201ms)
```text
[36m [2m❯[22m tests/v052-features.test.ts:[2m214:30[22m[39m
    [90m212|[39m     fs.appendFileSync(specPath, '\n- Clarified empty token returns fal…
    [90m213|[39m     const gapFinish = runCli(['finish', 'strict-token', '--trust', '--…
    [90m214|[39m     [34mexpect[39m(gapFinish[33m.[39mstatus)[33m.[39m[34mtoBe[39m([34m0[39m)[33m;[39m
    [90m   |[39m                              [31m^[39m
    [90m215|[39m     [34mexpect[39m([33mJSON[39m[33m.[39m[34mparse[39m(gapFinish[33m.[39mstdout)[33m.[39mfinished)[33m.[39m[34mtoBe[39m([35mtrue[39m)[33m;[39m
    [90m216|[39m   })[33m;[39m

[31m[2m⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯[1/1]⎯[22m[39m


[2m Test Files [22m [1m[31m1 failed[39m[22m[2m | [22m[1m[32m31 passed[39m[22m[90m (32)[39m
[2m      Tests [22m [1m[31m1 failed[39m[22m[2m | [22m[1m[32m180 passed[39m[22m[90m (181)[39m
[2m   Start at [22m 20:06:46
[2m   Duration [22m 81.87s[2m (tests 99%)[22m
```
- **Lint** (`npm run typecheck`): **PASS** (exit 0, 2577ms)
```text
> specrule@0.6.7 typecheck
> tsc --noEmit
```
- **Build** (`npm run build`): **PASS** (exit 0, 3170ms)
```text
> specrule@0.6.7 build
> tsc -p tsconfig.json
```

<!-- Machine-parsed section: keep headings and PASS/FAIL labels in English -->
### Verification Run — 2026-12-20T12:12:18.602Z
- Spec Validation: PASS (0 issue(s))
- Workspace Fingerprint: `590573ba1d510378`
- **Test** (`npm test`): **PASS** (exit 0, 78934ms)
```text
     [33m[2m✓[22m[39m [W4] merges clean committed worktree branches, rejects dirty worktrees, and aborts merge conflicts cleanly[33m 17030[2mms[22m[39m
     [33m[2m✓[22m[39m [W5] refuses removing a dirty worktree without --force and never creates a root .specrule/ directory[33m 4568[2mms[22m[39m
     [33m[2m✓[22m[39m [S1] syncs local-path and read-only Git spec stores into specrule/.stores/ + specrule/stores.lock without polluting codeFingerprint[33m 3111[2mms[22m[39m
     [33m[2m✓[22m[39m [S2] injects synced external store invariants under store:<name>/ into spec-index.json, context, and new[33m 2307[2mms[22m[39m
     [33m[2m✓[22m[39m [S3] fails closed on uncached update store pull failure while degrading softly on offline context consumption unless storesOnMissing=error[33m 3247[2mms[22m[39m
     [33m[2m✓[22m[39m [S4] reports store health in doctor and rejects illegal path-traversal store names[33m 2303[2mms[22m[39m
     [33m[2m✓[22m[39m [W2] supports --slice end-to-end lifecycle (create/list/status/merge/remove) with isolated slice touchGlobs[33m 9303[2mms[22m[39m
     [33m[2m✓[22m[39m [W4] refuses merging into dirty primary worktree or existing MERGE_HEAD without destroying user merge state[33m 5034[2mms[22m[39m
     [33m[2m✓[22m[39m [W1] detects cross-segment wildcard overlap (src/*/a.ts vs src/b/*.ts) without false negative[33m 1538[2mms[22m[39m
     [33m[2m✓[22m[39m [S1] cleans up stale .stores, stores.lock, and spec-index store:* entries when stores are removed, and handles missing store name safely[33m 1710[2mms[22m[39m

[2m Test Files [22m [1m[32m32 passed[39m[22m[90m (32)[39m
[2m      Tests [22m [1m[32m181 passed[39m[22m[90m (181)[39m
[2m   Start at [22m 20:10:57
[2m   Duration [22m 75.63s[2m (tests 99%, import 1%)[22m
```
- **Lint** (`npm run typecheck`): **PASS** (exit 0, 2196ms)
```text
> specrule@0.6.7 typecheck
> tsc --noEmit
```
- **Build** (`npm run build`): **PASS** (exit 0, 2773ms)
```text
> specrule@0.6.7 build
> tsc -p tsconfig.json
```

<!-- SPECRULE:REVIEW:START -->
### Two-Stage Review Record — 2026-12-20T12:12:20.958Z
- Workspace Fingerprint: `590573ba1d510378`
- Artifacts Fingerprint: `250c4d3233cc6e6e`
- Review Tier: `standard` (computed: `standard`, reviewer: `host`)
- Stage 1 Spec Compliance: PASS
- Stage 2 Code Quality: PASS
- Notes: SECOND_PASS: skipped (0 findings); verified 18 prod file(s), 7 scenario(s) mapped, 9 test(s) added.
<!-- SPECRULE:REVIEW:END -->
