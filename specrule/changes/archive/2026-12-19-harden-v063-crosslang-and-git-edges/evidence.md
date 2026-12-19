# Verification Evidence: harden-v063-crosslang-and-git-edges

<!-- Machine-parsed section: keep headings and PASS/FAIL labels in English -->
### Verification Run — 2026-12-19T14:11:52.056Z
- Spec Validation: PASS (0 issue(s))
- Workspace Fingerprint: `ac713696368d08ba`
- **Test** (`npm test`): **FAIL** (exit 1, 69456ms)
```text
[36m [2m❯[22m tests/v062-monorepo-paths.test.ts:[2m701:55[22m[39m
    [90m699|[39m     [34marchiveChange[39m(pkgRoot[33m,[39m changeId[33m,[39m { force[33m:[39m [35mtrue[39m })[33m;[39m
    [90m700|[39m     [35mconst[39m idx [33m=[39m [34mloadSpecIndex[39m(pkgRoot)[33m;[39m
    [90m701|[39m     [34mexpect[39m(idx[33m.[39mcapabilities[[32m'ledger'[39m][33m?.[39mcontractTests)[33m.[39m[34mtoEqual[39m([
    [90m   |[39m                                                       [31m^[39m
    [90m702|[39m       { file[33m:[39m [32m'tests/committed-fee.test.mjs'[39m[33m,[39m baselineTestCount[33m:[39m [34m2[39m }
    [90m703|[39m     ])[33m;[39m

[31m[2m⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯[3/3]⎯[22m[39m


[2m Test Files [22m [1m[31m2 failed[39m[22m[2m | [22m[1m[32m25 passed[39m[22m[90m (27)[39m
[2m      Tests [22m [1m[31m3 failed[39m[22m[2m | [22m[1m[32m148 passed[39m[22m[90m (151)[39m
[2m   Start at [22m 22:10:40
[2m   Duration [22m 66.19s[2m (tests 99%, import 1%, transform 1%)[22m
```
- **Lint** (`npm run typecheck`): **PASS** (exit 0, 2414ms)
```text
> specrule@0.6.3 typecheck
> tsc --noEmit
```
- **Build** (`npm run build`): **PASS** (exit 0, 2878ms)
```text
> specrule@0.6.3 build
> tsc -p tsconfig.json
```

<!-- Machine-parsed section: keep headings and PASS/FAIL labels in English -->
### Verification Run — 2026-12-19T14:15:17.679Z
- Spec Validation: PASS (0 issue(s))
- Workspace Fingerprint: `7ea840395eea88b4`
- **Test** (`npm test`): **PASS** (exit 0, 70426ms)
```text
     [33m[2m✓[22m[39m [W4] merges clean committed worktree branches, rejects dirty worktrees, and aborts merge conflicts cleanly[33m 13317[2mms[22m[39m
     [33m[2m✓[22m[39m [W5] refuses removing a dirty worktree without --force and never creates a root .specrule/ directory[33m 3661[2mms[22m[39m
     [33m[2m✓[22m[39m [S1] syncs local-path and read-only Git spec stores into specrule/.stores/ + specrule/stores.lock without polluting codeFingerprint[33m 2591[2mms[22m[39m
     [33m[2m✓[22m[39m [S2] injects synced external store invariants under store:<name>/ into spec-index.json, context, and new[33m 1602[2mms[22m[39m
     [33m[2m✓[22m[39m [S3] fails closed on uncached update store pull failure while degrading softly on offline context consumption unless storesOnMissing=error[33m 2629[2mms[22m[39m
     [33m[2m✓[22m[39m [S4] reports store health in doctor and rejects illegal path-traversal store names[33m 1872[2mms[22m[39m
     [33m[2m✓[22m[39m [W2] supports --slice end-to-end lifecycle (create/list/status/merge/remove) with isolated slice touchGlobs[33m 8850[2mms[22m[39m
     [33m[2m✓[22m[39m [W4] refuses merging into dirty primary worktree or existing MERGE_HEAD without destroying user merge state[33m 4757[2mms[22m[39m
     [33m[2m✓[22m[39m [W1] detects cross-segment wildcard overlap (src/*/a.ts vs src/b/*.ts) without false negative[33m 1622[2mms[22m[39m
     [33m[2m✓[22m[39m [S1] cleans up stale .stores, stores.lock, and spec-index store:* entries when stores are removed, and handles missing store name safely[33m 1659[2mms[22m[39m

[2m Test Files [22m [1m[32m27 passed[39m[22m[90m (27)[39m
[2m      Tests [22m [1m[32m151 passed[39m[22m[90m (151)[39m
[2m   Start at [22m 22:14:05
[2m   Duration [22m 66.87s[2m (tests 99%, import 1%)[22m
```
- **Lint** (`npm run typecheck`): **PASS** (exit 0, 2375ms)
```text
> specrule@0.6.3 typecheck
> tsc --noEmit
```
- **Build** (`npm run build`): **PASS** (exit 0, 2819ms)
```text
> specrule@0.6.3 build
> tsc -p tsconfig.json
```

### Adversarial Probe Receipt — 2026-12-19T14:22:35.773Z
- Code Fingerprint: `7ea840395eea88b4` (unchanged before/after probe)
- Probe Hash: `9b0280d4321741d5` | Cases: 4 | Assertions: 9 | Result: **FAIL** (exit 1, 3736ms)
- Files: specrule/changes/harden-v063-crosslang-and-git-edges/.probes/__sr_probe_adversarial.test.ts
```text
[2m  [[22m
[2m    "tests/committed.test.mjs",[22m
[31m+   "tests/unrelated.test.mjs",[39m
[2m  ][22m

[36m [2m❯[22m specrule/changes/harden-v063-crosslang-and-git-edges/.probes/__sr_probe_adversarial.test.ts:[2m142:50[22m[39m


[31m[2m⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯[3/3]⎯[22m[39m


[2m Test Files [22m [1m[31m1 failed[39m[22m[90m (1)[39m
[2m      Tests [22m [1m[31m3 failed[39m[22m[2m | [22m[1m[32m1 passed[39m[22m[90m (4)[39m
[2m   Start at [22m 22:22:32
[2m   Duration [22m 2.65s[2m (tests 71%, import 18%, transform 11%)[22m
```

### Adversarial Probe Receipt — 2026-12-19T14:24:56.283Z
- Code Fingerprint: `7ea840395eea88b4` (unchanged before/after probe)
- Probe Hash: `b5be43861350c6c2` | Cases: 4 | Assertions: 4 | Result: **FAIL** (exit 1, 4922ms)
- Files: specrule/changes/harden-v063-crosslang-and-git-edges/.probes/__sr_probe_adversarial.test.ts
```text
[36m [2m❯[22m specrule/changes/harden-v063-crosslang-and-git-edges/.probes/__sr_probe_adversarial.test.ts:[2m152:32[22m[39m
    [90m150|[39m     } [35mfinally[39m { fs[33m.[39m[34mrmSync[39m(tmp[33m,[39m { recursive[33m:[39m [35mtrue[39m[33m,[39m force[33m:[39m [35mtrue[39m })[33m;[39m }
    [90m151|[39m
    [90m152|[39m     expect({ files1, files2 }).toEqual({ files1: ['tests/committed.tes…
    [90m   |[39m                                [31m^[39m
    [90m153|[39m   })[33m;[39m
    [90m154|[39m })[33m;[39m

[31m[2m⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯[4/4]⎯[22m[39m


[2m Test Files [22m [1m[31m1 failed[39m[22m[90m (1)[39m
[2m      Tests [22m [1m[31m4 failed[39m[22m[90m (4)[39m
[2m   Start at [22m 22:24:52
[2m   Duration [22m 3.99s[2m (tests 95%, import 3%, transform 2%)[22m
```

### Adversarial Probe Receipt — 2026-12-19T14:30:43.518Z
- Code Fingerprint: `4ec0ad2d44e826ea` (unchanged before/after probe)
- Probe Hash: `cd139ffaf87af80a` | Cases: 4 | Assertions: 4 | Result: **PASS** (exit 0, 5231ms)
- Files: specrule/changes/harden-v063-crosslang-and-git-edges/.probes/__sr_probe_adversarial.test.ts
```text
[1m[30m[46m RUN [49m[39m[22m [36mv5.1.2 [39m[90mF:/ZcodeProject/SpecRule[39m

 [32m✓[39m specrule/changes/harden-v063-crosslang-and-git-edges/.probes/__sr_probe_adversarial.test.ts [2m([22m[2m4 tests[22m[2m)[22m[33m 3714[2mms[22m[39m
   [32m✓[39m v0.6.3 blind adversarial probes [2m(4)[22m
     [33m[2m✓[22m[39m [G1/G5] digit-prefixed acronyms & deep monorepo numstat -z boundaries[33m 1176[2mms[22m[39m
     [33m[2m✓[22m[39m [G2] 8-language counter adversarial lexing/stacking & v2 counterVersion preservation[33m 682[2mms[22m[39m
     [33m[2m✓[22m[39m [G3] C-quote surrogate UTF-8, separate-git-dir bad marker structure, and symlink slice guard[33m 921[2mms[22m[39m
     [33m[2m✓[22m[39m [G4] flag parsing rejects trailing garbage, normalizes .., and blocks junction escape[33m 934[2mms[22m[39m

[2m Test Files [22m [1m[32m1 passed[39m[22m[90m (1)[39m
[2m      Tests [22m [1m[32m4 passed[39m[22m[90m (4)[39m
[2m   Start at [22m 22:30:39
[2m   Duration [22m 4.19s[2m (tests 92%, import 4%, transform 4%)[22m
```

<!-- Machine-parsed section: keep headings and PASS/FAIL labels in English -->
### Verification Run — 2026-12-19T14:33:51.843Z
- Spec Validation: PASS (0 issue(s))
- Workspace Fingerprint: `265565f6ba11eb0a`
- **Test** (`npm test`): **PASS** (exit 0, 72622ms)
```text
     [33m[2m✓[22m[39m [W4] merges clean committed worktree branches, rejects dirty worktrees, and aborts merge conflicts cleanly[33m 14597[2mms[22m[39m
     [33m[2m✓[22m[39m [W5] refuses removing a dirty worktree without --force and never creates a root .specrule/ directory[33m 5035[2mms[22m[39m
     [33m[2m✓[22m[39m [S1] syncs local-path and read-only Git spec stores into specrule/.stores/ + specrule/stores.lock without polluting codeFingerprint[33m 2694[2mms[22m[39m
     [33m[2m✓[22m[39m [S2] injects synced external store invariants under store:<name>/ into spec-index.json, context, and new[33m 1991[2mms[22m[39m
     [33m[2m✓[22m[39m [S3] fails closed on uncached update store pull failure while degrading softly on offline context consumption unless storesOnMissing=error[33m 2695[2mms[22m[39m
     [33m[2m✓[22m[39m [S4] reports store health in doctor and rejects illegal path-traversal store names[33m 1984[2mms[22m[39m
     [33m[2m✓[22m[39m [W2] supports --slice end-to-end lifecycle (create/list/status/merge/remove) with isolated slice touchGlobs[33m 8897[2mms[22m[39m
     [33m[2m✓[22m[39m [W4] refuses merging into dirty primary worktree or existing MERGE_HEAD without destroying user merge state[33m 4590[2mms[22m[39m
     [33m[2m✓[22m[39m [W1] detects cross-segment wildcard overlap (src/*/a.ts vs src/b/*.ts) without false negative[33m 1508[2mms[22m[39m
     [33m[2m✓[22m[39m [S1] cleans up stale .stores, stores.lock, and spec-index store:* entries when stores are removed, and handles missing store name safely[33m 1609[2mms[22m[39m

[2m Test Files [22m [1m[32m27 passed[39m[22m[90m (27)[39m
[2m      Tests [22m [1m[32m152 passed[39m[22m[90m (152)[39m
[2m   Start at [22m 22:32:36
[2m   Duration [22m 69.49s[2m (tests 99%, import 1%)[22m
```
- **Lint** (`npm run typecheck`): **PASS** (exit 0, 2492ms)
```text
> specrule@0.6.3 typecheck
> tsc --noEmit
```
- **Build** (`npm run build`): **PASS** (exit 0, 3040ms)
```text
> specrule@0.6.3 build
> tsc -p tsconfig.json
```

### Adversarial Probe Receipt — 2026-12-19T14:34:12.872Z
- Code Fingerprint: `265565f6ba11eb0a` (unchanged before/after probe)
- Probe Hash: `cd139ffaf87af80a` | Cases: 4 | Assertions: 4 | Result: **PASS** (exit 0, 5471ms)
- Files: specrule/changes/harden-v063-crosslang-and-git-edges/.probes/__sr_probe_adversarial.test.ts
```text
[1m[30m[46m RUN [49m[39m[22m [36mv5.1.2 [39m[90mF:/ZcodeProject/SpecRule[39m

 [32m✓[39m specrule/changes/harden-v063-crosslang-and-git-edges/.probes/__sr_probe_adversarial.test.ts [2m([22m[2m4 tests[22m[2m)[22m[33m 4137[2mms[22m[39m
   [32m✓[39m v0.6.3 blind adversarial probes [2m(4)[22m
     [33m[2m✓[22m[39m [G1/G5] digit-prefixed acronyms & deep monorepo numstat -z boundaries[33m 1538[2mms[22m[39m
     [33m[2m✓[22m[39m [G2] 8-language counter adversarial lexing/stacking & v2 counterVersion preservation[33m 666[2mms[22m[39m
     [33m[2m✓[22m[39m [G3] C-quote surrogate UTF-8, separate-git-dir bad marker structure, and symlink slice guard[33m 954[2mms[22m[39m
     [33m[2m✓[22m[39m [G4] flag parsing rejects trailing garbage, normalizes .., and blocks junction escape[33m 977[2mms[22m[39m

[2m Test Files [22m [1m[32m1 passed[39m[22m[90m (1)[39m
[2m      Tests [22m [1m[32m4 passed[39m[22m[90m (4)[39m
[2m   Start at [22m 22:34:08
[2m   Duration [22m 4.42s[2m (tests 97%, import 2%, transform 1%)[22m
```

<!-- Machine-parsed section: keep headings and PASS/FAIL labels in English -->
### Verification Run — 2026-12-19T14:35:25.473Z
- Spec Validation: PASS (0 issue(s))
- Workspace Fingerprint: `265565f6ba11eb0a`
- **Test** (`npm test`): **FAIL** (exit 1, 66878ms)
```text
[36m [2m❯[22m tests/v040-features.test.ts:[2m135:27[22m[39m
    [90m133|[39m       dir
    [90m134|[39m     )[33m;[39m
    [90m135|[39m     [34mexpect[39m(closed[33m.[39mstatus)[33m.[39m[34mtoBe[39m([34m0[39m)[33m;[39m
    [90m   |[39m                           [31m^[39m
    [90m136|[39m     [34mexpect[39m(closed[33m.[39mstdout)[33m.[39m[34mtoContain[39m([32m'archived quick change'[39m)[33m;[39m
    [90m137|[39m     [34mexpect[39m(closed[33m.[39mstdout)[33m.[39m[34mtoContain[39m([32m'Archive ✔'[39m)[33m;[39m

[31m[2m⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯[1/1]⎯[22m[39m


[2m Test Files [22m [1m[31m1 failed[39m[22m[2m | [22m[1m[32m26 passed[39m[22m[90m (27)[39m
[2m      Tests [22m [1m[31m1 failed[39m[22m[2m | [22m[1m[32m151 passed[39m[22m[90m (152)[39m
[2m   Start at [22m 22:34:16
[2m   Duration [22m 63.33s[2m (tests 99%, import 1%)[22m
```
- **Lint** (`npm run typecheck`): **PASS** (exit 0, 2434ms)
```text
> specrule@0.6.3 typecheck
> tsc --noEmit
```
- **Build** (`npm run build`): **PASS** (exit 0, 3063ms)
```text
> specrule@0.6.3 build
> tsc -p tsconfig.json
```

<!-- Machine-parsed section: keep headings and PASS/FAIL labels in English -->
### Verification Run — 2026-12-19T14:38:04.468Z
- Spec Validation: PASS (0 issue(s))
- Workspace Fingerprint: `265565f6ba11eb0a`
- **Test** (`npm test`): **PASS** (exit 0, 66725ms)
```text
     [33m[2m✓[22m[39m [W4] merges clean committed worktree branches, rejects dirty worktrees, and aborts merge conflicts cleanly[33m 12486[2mms[22m[39m
     [33m[2m✓[22m[39m [W5] refuses removing a dirty worktree without --force and never creates a root .specrule/ directory[33m 3571[2mms[22m[39m
     [33m[2m✓[22m[39m [S1] syncs local-path and read-only Git spec stores into specrule/.stores/ + specrule/stores.lock without polluting codeFingerprint[33m 2374[2mms[22m[39m
     [33m[2m✓[22m[39m [S2] injects synced external store invariants under store:<name>/ into spec-index.json, context, and new[33m 1741[2mms[22m[39m
     [33m[2m✓[22m[39m [S3] fails closed on uncached update store pull failure while degrading softly on offline context consumption unless storesOnMissing=error[33m 2523[2mms[22m[39m
     [33m[2m✓[22m[39m [S4] reports store health in doctor and rejects illegal path-traversal store names[33m 1782[2mms[22m[39m
     [33m[2m✓[22m[39m [W2] supports --slice end-to-end lifecycle (create/list/status/merge/remove) with isolated slice touchGlobs[33m 7845[2mms[22m[39m
     [33m[2m✓[22m[39m [W4] refuses merging into dirty primary worktree or existing MERGE_HEAD without destroying user merge state[33m 4382[2mms[22m[39m
     [33m[2m✓[22m[39m [W1] detects cross-segment wildcard overlap (src/*/a.ts vs src/b/*.ts) without false negative[33m 1768[2mms[22m[39m
     [33m[2m✓[22m[39m [S1] cleans up stale .stores, stores.lock, and spec-index store:* entries when stores are removed, and handles missing store name safely[33m 1574[2mms[22m[39m

[2m Test Files [22m [1m[32m27 passed[39m[22m[90m (27)[39m
[2m      Tests [22m [1m[32m152 passed[39m[22m[90m (152)[39m
[2m   Start at [22m 22:36:55
[2m   Duration [22m 63.50s[2m (tests 99%, import 1%)[22m
```
- **Lint** (`npm run typecheck`): **PASS** (exit 0, 2384ms)
```text
> specrule@0.6.3 typecheck
> tsc --noEmit
```
- **Build** (`npm run build`): **PASS** (exit 0, 2702ms)
```text
> specrule@0.6.3 build
> tsc -p tsconfig.json
```

<!-- SPECRULE:REVIEW:START -->
### Two-Stage Review Record — 2026-12-19T14:38:06.298Z
- Workspace Fingerprint: `265565f6ba11eb0a`
- Artifacts Fingerprint: `c4eca3af47d95c68`
- Review Tier: `strict` (computed: `strict`, reviewer: `subagent`)
- Stage 1 Spec Compliance: PASS
- Stage 2 Code Quality: PASS
- Notes: Verified STRICT change (8 prod file(s), probe 4 cases / 4 assertions PASS).
<!-- SPECRULE:REVIEW:END -->
