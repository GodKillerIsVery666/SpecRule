# Verification Evidence: add-v060-worktree-and-stores

<!-- Machine-parsed section: keep headings and PASS/FAIL labels in English -->
### Verification Run — 2026-12-18T16:47:00.511Z
- Spec Validation: PASS (0 issue(s))
- Workspace Fingerprint: `0c2b3a3c0bbfa5ea`
- **Test** (`npm test`): **PASS** (exit 0, 47039ms)
```text
     [33m[2m✓[22m[39m [H2] rejects --local when specrule/config.yaml is Git-tracked and protects tracked skills, commands, and hooks on local install and uninstall[33m 9657[2mms[22m[39m
     [33m[2m✓[22m[39m [H3] prunes orphaned .agents/skills/specrule-* when switching to a dedicated-skills tool while keeping user skills and zero doctor drift[33m 1746[2mms[22m[39m
     [33m[2m✓[22m[39m [H4] supports --no-local and --no-gitignore-adapters on update to cleanly exit stealth/gitignore modes and remove managed blocks[33m 5161[2mms[22m[39m
     [33m[2m✓[22m[39m [H5] prefixes .git/info/exclude entries with git --show-prefix in a monorepo subdirectory so git status stays 100% clean[33m 2505[2mms[22m[39m
     [33m[2m✓[22m[39m [H6] detects ONLY gemini (not antigravity) when workspace contains .gemini or GEMINI.md[33m 517[2mms[22m[39m
     [33m[2m✓[22m[39m [H7] warns and skips non-object .claude/settings.json (null or array) without crashing or losing user data[33m 979[2mms[22m[39m
     [33m[2m✓[22m[39m [H8] aborts when explicit --tools resolves to zero valid tools, preserves config.tools, and reports 24 tools in CLI help[33m 1099[2mms[22m[39m
     [33m[2m✓[22m[39m [H9] shows untrusted commands in finish (exit 3 on store error), honors requireTdd: false, and propagates timeout exit codes 124/125[33m 13799[2mms[22m[39m
     [33m[2m✓[22m[39m [H10] does not persist --allow-no-red when a non-RED gate fails and omits [RED waived] when RED is valid[33m 4915[2mms[22m[39m
     [33m[2m✓[22m[39m [H14] invalidates disk fingerprint cache on same-millisecond same-size edits and preserves space-prefixed filenames[33m 498[2mms[22m[39m

[2m Test Files [22m [1m[32m20 passed[39m[22m[90m (20)[39m
[2m      Tests [22m [1m[32m109 passed[39m[22m[90m (109)[39m
[2m   Start at [22m 00:46:11
[2m   Duration [22m 43.99s[2m (tests 99%, import 1%)[22m
```
- **Lint** (`npm run typecheck`): **PASS** (exit 0, 2116ms)
```text
> specrule@0.6.0 typecheck
> tsc --noEmit
```
- **Build** (`npm run build`): **PASS** (exit 0, 2641ms)
```text
> specrule@0.6.0 build
> tsc -p tsconfig.json
```

<!-- Machine-parsed section: keep headings and PASS/FAIL labels in English -->
### Verification Run — 2026-12-18T16:59:24.759Z
- Spec Validation: PASS (0 issue(s))
- Workspace Fingerprint: `188aa1f252c9f967`
- **Test** (`npm test`): **PASS** (exit 0, 51742ms)
```text
     [33m[2m✓[22m[39m [W4] merges clean committed worktree branches, rejects dirty worktrees, and aborts merge conflicts cleanly[33m 8720[2mms[22m[39m
     [33m[2m✓[22m[39m [W5] refuses removing a dirty worktree without --force and never creates a root .specrule/ directory[33m 2864[2mms[22m[39m
     [33m[2m✓[22m[39m [S1] syncs local-path and read-only Git spec stores into specrule/.stores/ + specrule/stores.lock without polluting codeFingerprint[33m 2017[2mms[22m[39m
     [33m[2m✓[22m[39m [S2] injects synced external store invariants under store:<name>/ into spec-index.json, context, and new[33m 1274[2mms[22m[39m
     [33m[2m✓[22m[39m [S3] fails closed on uncached update store pull failure while degrading softly on offline context consumption unless storesOnMissing=error[33m 2128[2mms[22m[39m
     [33m[2m✓[22m[39m [S4] reports store health in doctor and rejects illegal path-traversal store names[33m 1430[2mms[22m[39m
     [33m[2m✓[22m[39m [W2] supports --slice end-to-end lifecycle (create/list/status/merge/remove) with isolated slice touchGlobs[33m 6878[2mms[22m[39m
     [33m[2m✓[22m[39m [W4] refuses merging into dirty primary worktree or existing MERGE_HEAD without destroying user merge state[33m 4008[2mms[22m[39m
     [33m[2m✓[22m[39m [W1] detects cross-segment wildcard overlap (src/*/a.ts vs src/b/*.ts) without false negative[33m 1411[2mms[22m[39m
     [33m[2m✓[22m[39m [S1] cleans up stale .stores, stores.lock, and spec-index store:* entries when stores are removed, and handles missing store name safely[33m 1458[2mms[22m[39m

[2m Test Files [22m [1m[32m20 passed[39m[22m[90m (20)[39m
[2m      Tests [22m [1m[32m113 passed[39m[22m[90m (113)[39m
[2m   Start at [22m 00:58:31
[2m   Duration [22m 48.60s[2m (tests 97%, import 1%, transform 1%)[22m
```
- **Lint** (`npm run typecheck`): **PASS** (exit 0, 2158ms)
```text
> specrule@0.6.0 typecheck
> tsc --noEmit
```
- **Build** (`npm run build`): **PASS** (exit 0, 2474ms)
```text
> specrule@0.6.0 build
> tsc -p tsconfig.json
```

### Adversarial Probe Receipt — 2026-12-18T17:04:19.274Z
- Code Fingerprint: `188aa1f252c9f967` (unchanged before/after probe)
- Probe Hash: `3e1b8cccfc9f52c3` | Cases: 4 | Assertions: 10 | Result: **FAIL** (exit 1, 3741ms)
- Files: specrule/changes/add-v060-worktree-and-stores/.probes/__sr_probe_v060.test.ts
```text
[36m [2m❯[22m specrule/changes/add-v060-worktree-and-stores/.probes/__sr_probe_v060.test.ts:[2m144:23[22m[39m
    [90m142|[39m     })[33m;[39m
    [90m143|[39m     [35mconst[39m subRes [33m=[39m [34msyncSpecStores[39m(proj[33m,[39m cfgSub)[33m;[39m
    [90m144|[39m     [34mexpect[39m(subRes[33m.[39mok)[33m.[39m[34mtoBe[39m([35mfalse[39m)[33m;[39m
    [90m   |[39m                       [31m^[39m
    [90m145|[39m     expect(fs.existsSync(path.join(getStoresCacheRoot(proj), 'sub-esca…
    [90m146|[39m   })[33m;[39m

[31m[2m⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯[4/4]⎯[22m[39m


[2m Test Files [22m [1m[31m1 failed[39m[22m[90m (1)[39m
[2m      Tests [22m [1m[31m4 failed[39m[22m[90m (4)[39m
[2m   Start at [22m 01:04:16
[2m   Duration [22m 2.72s[2m (tests 73%, import 17%, transform 10%)[22m
```

### Adversarial Probe Receipt — 2026-12-18T17:06:34.823Z
- Code Fingerprint: `c6c8a53997996549` (unchanged before/after probe)
- Probe Hash: `3e1b8cccfc9f52c3` | Cases: 4 | Assertions: 10 | Result: **PASS** (exit 0, 3207ms)
- Files: specrule/changes/add-v060-worktree-and-stores/.probes/__sr_probe_v060.test.ts
```text
[1m[30m[46m RUN [49m[39m[22m [36mv5.1.2 [39m[90mF:/ZcodeProject/SpecRule[39m

 [32m✓[39m specrule/changes/add-v060-worktree-and-stores/.probes/__sr_probe_v060.test.ts [2m([22m[2m4 tests[22m[2m)[22m[33m 1958[2mms[22m[39m
   [32m✓[39m v0.6.0 strict blind adversarial probes [2m(4)[22m
     [33m[2m✓[22m[39m [W1] worktree create rejects overlapping unchecked tasks.md [files:] slices[33m 342[2mms[22m[39m
     [33m[2m✓[22m[39m [W3][W4] out-of-bounds renamed commit cannot bypass merge guard after worktree remove[33m 1455[2mms[22m[39m

[2m Test Files [22m [1m[32m1 passed[39m[22m[90m (1)[39m
[2m      Tests [22m [1m[32m4 passed[39m[22m[90m (4)[39m
[2m   Start at [22m 01:06:32
[2m   Duration [22m 2.30s[2m (tests 90%, import 5%, transform 5%)[22m
```

<!-- Machine-parsed section: keep headings and PASS/FAIL labels in English -->
### Verification Run — 2026-12-18T17:07:58.185Z
- Spec Validation: PASS (0 issue(s))
- Workspace Fingerprint: `c6c8a53997996549`
- **Test** (`npm test`): **PASS** (exit 0, 51444ms)
```text
     [33m[2m✓[22m[39m [W4] merges clean committed worktree branches, rejects dirty worktrees, and aborts merge conflicts cleanly[33m 9033[2mms[22m[39m
     [33m[2m✓[22m[39m [W5] refuses removing a dirty worktree without --force and never creates a root .specrule/ directory[33m 2840[2mms[22m[39m
     [33m[2m✓[22m[39m [S1] syncs local-path and read-only Git spec stores into specrule/.stores/ + specrule/stores.lock without polluting codeFingerprint[33m 1961[2mms[22m[39m
     [33m[2m✓[22m[39m [S2] injects synced external store invariants under store:<name>/ into spec-index.json, context, and new[33m 1310[2mms[22m[39m
     [33m[2m✓[22m[39m [S3] fails closed on uncached update store pull failure while degrading softly on offline context consumption unless storesOnMissing=error[33m 2066[2mms[22m[39m
     [33m[2m✓[22m[39m [S4] reports store health in doctor and rejects illegal path-traversal store names[33m 1471[2mms[22m[39m
     [33m[2m✓[22m[39m [W2] supports --slice end-to-end lifecycle (create/list/status/merge/remove) with isolated slice touchGlobs[33m 6725[2mms[22m[39m
     [33m[2m✓[22m[39m [W4] refuses merging into dirty primary worktree or existing MERGE_HEAD without destroying user merge state[33m 4056[2mms[22m[39m
     [33m[2m✓[22m[39m [W1] detects cross-segment wildcard overlap (src/*/a.ts vs src/b/*.ts) without false negative[33m 1499[2mms[22m[39m
     [33m[2m✓[22m[39m [S1] cleans up stale .stores, stores.lock, and spec-index store:* entries when stores are removed, and handles missing store name safely[33m 1383[2mms[22m[39m

[2m Test Files [22m [1m[32m20 passed[39m[22m[90m (20)[39m
[2m      Tests [22m [1m[32m113 passed[39m[22m[90m (113)[39m
[2m   Start at [22m 01:07:04
[2m   Duration [22m 48.43s[2m (tests 98%, import 1%, transform 1%)[22m
```
- **Lint** (`npm run typecheck`): **PASS** (exit 0, 2157ms)
```text
> specrule@0.6.0 typecheck
> tsc --noEmit
```
- **Build** (`npm run build`): **PASS** (exit 0, 2754ms)
```text
> specrule@0.6.0 build
> tsc -p tsconfig.json
```

<!-- SPECRULE:REVIEW:START -->
### Two-Stage Review Record — 2026-12-18T17:08:56.773Z
- Workspace Fingerprint: `c6c8a53997996549`
- Artifacts Fingerprint: `196cdee5f105d110`
- Review Tier: `strict` (computed: `strict`, reviewer: `subagent`)
- Stage 1 Spec Compliance: PASS
- Stage 2 Code Quality: PASS
- Notes: Verified STRICT change (19 prod file(s), probe 4 cases / 10 assertions PASS).
<!-- SPECRULE:REVIEW:END -->

<!-- Machine-parsed section: keep headings and PASS/FAIL labels in English -->
### Verification Run — 2026-12-18T17:08:55.264Z
- Spec Validation: PASS (0 issue(s))
- Workspace Fingerprint: `c6c8a53997996549`
- **Test** (`npm test`): **PASS** (exit 0, 50506ms)
```text
     [33m[2m✓[22m[39m [W4] merges clean committed worktree branches, rejects dirty worktrees, and aborts merge conflicts cleanly[33m 8553[2mms[22m[39m
     [33m[2m✓[22m[39m [W5] refuses removing a dirty worktree without --force and never creates a root .specrule/ directory[33m 2917[2mms[22m[39m
     [33m[2m✓[22m[39m [S1] syncs local-path and read-only Git spec stores into specrule/.stores/ + specrule/stores.lock without polluting codeFingerprint[33m 2089[2mms[22m[39m
     [33m[2m✓[22m[39m [S2] injects synced external store invariants under store:<name>/ into spec-index.json, context, and new[33m 1316[2mms[22m[39m
     [33m[2m✓[22m[39m [S3] fails closed on uncached update store pull failure while degrading softly on offline context consumption unless storesOnMissing=error[33m 2234[2mms[22m[39m
     [33m[2m✓[22m[39m [S4] reports store health in doctor and rejects illegal path-traversal store names[33m 1493[2mms[22m[39m
     [33m[2m✓[22m[39m [W2] supports --slice end-to-end lifecycle (create/list/status/merge/remove) with isolated slice touchGlobs[33m 6893[2mms[22m[39m
     [33m[2m✓[22m[39m [W4] refuses merging into dirty primary worktree or existing MERGE_HEAD without destroying user merge state[33m 4087[2mms[22m[39m
     [33m[2m✓[22m[39m [W1] detects cross-segment wildcard overlap (src/*/a.ts vs src/b/*.ts) without false negative[33m 1420[2mms[22m[39m
     [33m[2m✓[22m[39m [S1] cleans up stale .stores, stores.lock, and spec-index store:* entries when stores are removed, and handles missing store name safely[33m 1460[2mms[22m[39m

[2m Test Files [22m [1m[32m20 passed[39m[22m[90m (20)[39m
[2m      Tests [22m [1m[32m113 passed[39m[22m[90m (113)[39m
[2m   Start at [22m 01:08:03
[2m   Duration [22m 47.29s[2m (tests 99%, import 1%)[22m
```
- **Lint** (`npm run typecheck`): **PASS** (exit 0, 2067ms)
```text
> specrule@0.6.0 typecheck
> tsc --noEmit
```
- **Build** (`npm run build`): **PASS** (exit 0, 2455ms)
```text
> specrule@0.6.0 build
> tsc -p tsconfig.json
```

