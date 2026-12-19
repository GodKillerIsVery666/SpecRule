# Verification Evidence: add-v061-probe-mounts-and-subagent-playbook

<!-- Machine-parsed section: keep headings and PASS/FAIL labels in English -->
### Verification Run — 2026-12-19T02:12:33.875Z
- Spec Validation: PASS (0 issue(s))
- Workspace Fingerprint: `700ec8ca895aa0f8`
- **Test** (`npm test`): **PASS** (exit 0, 64460ms)
```text
     [33m[2m✓[22m[39m [W4] merges clean committed worktree branches, rejects dirty worktrees, and aborts merge conflicts cleanly[33m 10422[2mms[22m[39m
     [33m[2m✓[22m[39m [W5] refuses removing a dirty worktree without --force and never creates a root .specrule/ directory[33m 3709[2mms[22m[39m
     [33m[2m✓[22m[39m [S1] syncs local-path and read-only Git spec stores into specrule/.stores/ + specrule/stores.lock without polluting codeFingerprint[33m 2688[2mms[22m[39m
     [33m[2m✓[22m[39m [S2] injects synced external store invariants under store:<name>/ into spec-index.json, context, and new[33m 1730[2mms[22m[39m
     [33m[2m✓[22m[39m [S3] fails closed on uncached update store pull failure while degrading softly on offline context consumption unless storesOnMissing=error[33m 2936[2mms[22m[39m
     [33m[2m✓[22m[39m [S4] reports store health in doctor and rejects illegal path-traversal store names[33m 1995[2mms[22m[39m
     [33m[2m✓[22m[39m [W2] supports --slice end-to-end lifecycle (create/list/status/merge/remove) with isolated slice touchGlobs[33m 9304[2mms[22m[39m
     [33m[2m✓[22m[39m [W4] refuses merging into dirty primary worktree or existing MERGE_HEAD without destroying user merge state[33m 5018[2mms[22m[39m
     [33m[2m✓[22m[39m [W1] detects cross-segment wildcard overlap (src/*/a.ts vs src/b/*.ts) without false negative[33m 1844[2mms[22m[39m
     [33m[2m✓[22m[39m [S1] cleans up stale .stores, stores.lock, and spec-index store:* entries when stores are removed, and handles missing store name safely[33m 1825[2mms[22m[39m

[2m Test Files [22m [1m[32m22 passed[39m[22m[90m (22)[39m
[2m      Tests [22m [1m[32m129 passed[39m[22m[90m (129)[39m
[2m   Start at [22m 10:11:27
[2m   Duration [22m 60.23s[2m (tests 98%, import 1%, transform 1%)[22m
```
- **Lint** (`npm run typecheck`): **PASS** (exit 0, 2824ms)
```text
> specrule@0.6.1 typecheck
> tsc --noEmit
```
- **Build** (`npm run build`): **PASS** (exit 0, 3368ms)
```text
> specrule@0.6.1 build
> tsc -p tsconfig.json
```

### Adversarial Probe Receipt — 2026-12-19T02:19:21.032Z
- Code Fingerprint: `700ec8ca895aa0f8` (unchanged before/after probe)
- Probe Hash: `3c8d6a3d6e57e980` | Cases: 4 | Assertions: 11 | Result: **FAIL** (exit 1, 2498ms)
- Files: specrule/changes/add-v061-probe-mounts-and-subagent-playbook/.probes/__sr_probe_v061_adversarial.test.ts
```text
    [90m 48|[39m   [35mconst[39m cleaned [33m=[39m commands[33m.[39m[34mmap[39m((c) [33m=>[39m c[33m.[39m[34mtrim[39m())[33m.[39m[34mfilter[39m([33mBoolean[39m)[33m;[39m
    [90m   |[39m                                         [31m^[39m
    [90m 49|[39m   [35mconst[39m scripts [33m=[39m [34mreadNormalizedPackageScripts[39m(projectRoot)[33m;[39m
    [90m 50|[39m   [35mreturn[39m crypto
[90m [2m❯[22m computeCommandsDigest src/core/trust.ts:[2m48:28[22m[39m
[90m [2m❯[22m isCommandSetTrusted src/core/trust.ts:[2m134:24[22m[39m
[90m [2m❯[22m specrule/changes/add-v061-probe-mounts-and-subagent-playbook/.probes/__sr_probe_v061_adversarial.test.ts:[2m63:45[22m[39m

[31m[2m⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯[1/1]⎯[22m[39m


[2m Test Files [22m [1m[31m1 failed[39m[22m[90m (1)[39m
[2m      Tests [22m [1m[31m1 failed[39m[22m[2m | [22m[1m[32m3 passed[39m[22m[90m (4)[39m
[2m   Start at [22m 10:19:19
[2m   Duration [22m 1.41s[2m (tests 54%, import 29%, transform 17%)[22m
```

### Adversarial Probe Receipt — 2026-12-19T02:20:46.180Z
- Code Fingerprint: `79566faa4c0b8549` (unchanged before/after probe)
- Probe Hash: `3c8d6a3d6e57e980` | Cases: 4 | Assertions: 11 | Result: **PASS** (exit 0, 1870ms)
- Files: specrule/changes/add-v061-probe-mounts-and-subagent-playbook/.probes/__sr_probe_v061_adversarial.test.ts
```text
[1m[30m[46m RUN [49m[39m[22m [36mv5.1.2 [39m[90mF:/ZcodeProject/SpecRule[39m

 [32m✓[39m specrule/changes/add-v061-probe-mounts-and-subagent-playbook/.probes/__sr_probe_v061_adversarial.test.ts [2m([22m[2m4 tests[22m[2m)[22m[33m 547[2mms[22m[39m

[2m Test Files [22m [1m[32m1 passed[39m[22m[90m (1)[39m
[2m      Tests [22m [1m[32m4 passed[39m[22m[90m (4)[39m
[2m   Start at [22m 10:20:45
[2m   Duration [22m 923ms[2m (tests 71%, import 15%, transform 13%, worker 1%)[22m
```

<!-- Machine-parsed section: keep headings and PASS/FAIL labels in English -->
### Verification Run — 2026-12-19T02:22:04.420Z
- Spec Validation: PASS (0 issue(s))
- Workspace Fingerprint: `79566faa4c0b8549`
- **Test** (`npm test`): **PASS** (exit 0, 57949ms)
```text
     [33m[2m✓[22m[39m [W4] merges clean committed worktree branches, rejects dirty worktrees, and aborts merge conflicts cleanly[33m 10268[2mms[22m[39m
     [33m[2m✓[22m[39m [W5] refuses removing a dirty worktree without --force and never creates a root .specrule/ directory[33m 3295[2mms[22m[39m
     [33m[2m✓[22m[39m [S1] syncs local-path and read-only Git spec stores into specrule/.stores/ + specrule/stores.lock without polluting codeFingerprint[33m 2318[2mms[22m[39m
     [33m[2m✓[22m[39m [S2] injects synced external store invariants under store:<name>/ into spec-index.json, context, and new[33m 1549[2mms[22m[39m
     [33m[2m✓[22m[39m [S3] fails closed on uncached update store pull failure while degrading softly on offline context consumption unless storesOnMissing=error[33m 2412[2mms[22m[39m
     [33m[2m✓[22m[39m [S4] reports store health in doctor and rejects illegal path-traversal store names[33m 1744[2mms[22m[39m
     [33m[2m✓[22m[39m [W2] supports --slice end-to-end lifecycle (create/list/status/merge/remove) with isolated slice touchGlobs[33m 7608[2mms[22m[39m
     [33m[2m✓[22m[39m [W4] refuses merging into dirty primary worktree or existing MERGE_HEAD without destroying user merge state[33m 4188[2mms[22m[39m
     [33m[2m✓[22m[39m [W1] detects cross-segment wildcard overlap (src/*/a.ts vs src/b/*.ts) without false negative[33m 1449[2mms[22m[39m
     [33m[2m✓[22m[39m [S1] cleans up stale .stores, stores.lock, and spec-index store:* entries when stores are removed, and handles missing store name safely[33m 1493[2mms[22m[39m

[2m Test Files [22m [1m[32m23 passed[39m[22m[90m (23)[39m
[2m      Tests [22m [1m[32m133 passed[39m[22m[90m (133)[39m
[2m   Start at [22m 10:21:04
[2m   Duration [22m 54.99s[2m (tests 98%, import 1%, transform 1%)[22m
```
- **Lint** (`npm run typecheck`): **PASS** (exit 0, 2190ms)
```text
> specrule@0.6.1 typecheck
> tsc --noEmit
```
- **Build** (`npm run build`): **PASS** (exit 0, 2535ms)
```text
> specrule@0.6.1 build
> tsc -p tsconfig.json
```

<!-- SPECRULE:REVIEW:START -->
### Two-Stage Review Record — 2026-12-19T02:22:05.932Z
- Workspace Fingerprint: `79566faa4c0b8549`
- Artifacts Fingerprint: `c662c32abd34ff7d`
- Review Tier: `strict` (computed: `strict`, reviewer: `subagent`)
- Stage 1 Spec Compliance: PASS
- Stage 2 Code Quality: PASS
- Notes: Verified STRICT change (11 prod file(s), probe 4 cases / 11 assertions PASS). [RED waived: Fixed CLI flag typo in [P3] from --override-tier standard to real --tier standard --override-tier]
<!-- SPECRULE:REVIEW:END -->
