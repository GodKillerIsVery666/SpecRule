# Verification Evidence: harden-v062-slice-red-and-trust-native

<!-- Machine-parsed section: keep headings and PASS/FAIL labels in English -->
### Verification Run — 2026-12-19T06:14:18.998Z
- Spec Validation: PASS (0 issue(s))
- Workspace Fingerprint: `20fd199441025ba8`
- **Test** (`npm test`): **PASS** (exit 0, 62222ms)
```text
     [33m[2m✓[22m[39m [W4] merges clean committed worktree branches, rejects dirty worktrees, and aborts merge conflicts cleanly[33m 11162[2mms[22m[39m
     [33m[2m✓[22m[39m [W5] refuses removing a dirty worktree without --force and never creates a root .specrule/ directory[33m 3488[2mms[22m[39m
     [33m[2m✓[22m[39m [S1] syncs local-path and read-only Git spec stores into specrule/.stores/ + specrule/stores.lock without polluting codeFingerprint[33m 2561[2mms[22m[39m
     [33m[2m✓[22m[39m [S2] injects synced external store invariants under store:<name>/ into spec-index.json, context, and new[33m 1556[2mms[22m[39m
     [33m[2m✓[22m[39m [S3] fails closed on uncached update store pull failure while degrading softly on offline context consumption unless storesOnMissing=error[33m 2570[2mms[22m[39m
     [33m[2m✓[22m[39m [S4] reports store health in doctor and rejects illegal path-traversal store names[33m 1717[2mms[22m[39m
     [33m[2m✓[22m[39m [W2] supports --slice end-to-end lifecycle (create/list/status/merge/remove) with isolated slice touchGlobs[33m 7765[2mms[22m[39m
     [33m[2m✓[22m[39m [W4] refuses merging into dirty primary worktree or existing MERGE_HEAD without destroying user merge state[33m 4147[2mms[22m[39m
     [33m[2m✓[22m[39m [W1] detects cross-segment wildcard overlap (src/*/a.ts vs src/b/*.ts) without false negative[33m 1472[2mms[22m[39m
     [33m[2m✓[22m[39m [S1] cleans up stale .stores, stores.lock, and spec-index store:* entries when stores are removed, and handles missing store name safely[33m 1376[2mms[22m[39m

[2m Test Files [22m [1m[32m25 passed[39m[22m[90m (25)[39m
[2m      Tests [22m [1m[32m139 passed[39m[22m[90m (139)[39m
[2m   Start at [22m 14:13:14
[2m   Duration [22m 59.13s[2m (tests 99%, import 1%)[22m
```
- **Lint** (`npm run typecheck`): **PASS** (exit 0, 2215ms)
```text
> specrule@0.6.2 typecheck
> tsc --noEmit
```
- **Build** (`npm run build`): **PASS** (exit 0, 2749ms)
```text
> specrule@0.6.2 build
> tsc -p tsconfig.json
```

### Adversarial Probe Receipt — 2026-12-19T06:20:07.597Z
- Code Fingerprint: `20fd199441025ba8` (unchanged before/after probe)
- Probe Hash: `8624f77ac6c290a2` | Cases: 4 | Assertions: 11 | Result: **PASS** (exit 0, 4614ms)
- Files: specrule/changes/harden-v062-slice-red-and-trust-native/.probes/__sr_probe_adversarial.test.ts
```text
[1m[30m[46m RUN [49m[39m[22m [36mv5.1.2 [39m[90mF:/ZcodeProject/SpecRule[39m

 [32m✓[39m specrule/changes/harden-v062-slice-red-and-trust-native/.probes/__sr_probe_adversarial.test.ts [2m([22m[2m4 tests[22m[2m)[22m[33m 2987[2mms[22m[39m
   [32m✓[39m v0.6.2 adversarial blind probes ([H1] [H2] Invariant) [2m(4)[22m
     [33m[2m✓[22m[39m [H1] 拦阻切片工作树：detached HEAD、伪装分支、Monorepo 子目录、符号链接与无效 worktreeSlices 条目[33m 817[2mms[22m[39m
     [33m[2m✓[22m[39m [H1][Invariant] 主工作树（含同名切片分支与自指元数据）及普通开发者 linked worktree 零误伤[33m 1192[2mms[22m[39m
     [33m[2m✓[22m[39m [H1] 裸仓 linked worktree（父目录伪造 worktreeSlices）与非 Git 目录安全放行[33m 947[2mms[22m[39m

[2m Test Files [22m [1m[32m1 passed[39m[22m[90m (1)[39m
[2m      Tests [22m [1m[32m4 passed[39m[22m[90m (4)[39m
[2m   Start at [22m 14:20:03
[2m   Duration [22m 3.69s[2m (tests 84%, import 10%, transform 6%)[22m
```

<!-- Machine-parsed section: keep headings and PASS/FAIL labels in English -->
### Verification Run — 2026-12-19T06:21:41.968Z
- Spec Validation: PASS (0 issue(s))
- Workspace Fingerprint: `20fd199441025ba8`
- **Test** (`npm test`): **PASS** (exit 0, 62968ms)
```text
     [33m[2m✓[22m[39m [W4] merges clean committed worktree branches, rejects dirty worktrees, and aborts merge conflicts cleanly[33m 11021[2mms[22m[39m
     [33m[2m✓[22m[39m [W5] refuses removing a dirty worktree without --force and never creates a root .specrule/ directory[33m 3436[2mms[22m[39m
     [33m[2m✓[22m[39m [S1] syncs local-path and read-only Git spec stores into specrule/.stores/ + specrule/stores.lock without polluting codeFingerprint[33m 2320[2mms[22m[39m
     [33m[2m✓[22m[39m [S2] injects synced external store invariants under store:<name>/ into spec-index.json, context, and new[33m 1521[2mms[22m[39m
     [33m[2m✓[22m[39m [S3] fails closed on uncached update store pull failure while degrading softly on offline context consumption unless storesOnMissing=error[33m 2455[2mms[22m[39m
     [33m[2m✓[22m[39m [S4] reports store health in doctor and rejects illegal path-traversal store names[33m 1660[2mms[22m[39m
     [33m[2m✓[22m[39m [W2] supports --slice end-to-end lifecycle (create/list/status/merge/remove) with isolated slice touchGlobs[33m 7830[2mms[22m[39m
     [33m[2m✓[22m[39m [W4] refuses merging into dirty primary worktree or existing MERGE_HEAD without destroying user merge state[33m 4225[2mms[22m[39m
     [33m[2m✓[22m[39m [W1] detects cross-segment wildcard overlap (src/*/a.ts vs src/b/*.ts) without false negative[33m 1545[2mms[22m[39m
     [33m[2m✓[22m[39m [S1] cleans up stale .stores, stores.lock, and spec-index store:* entries when stores are removed, and handles missing store name safely[33m 1566[2mms[22m[39m

[2m Test Files [22m [1m[32m25 passed[39m[22m[90m (25)[39m
[2m      Tests [22m [1m[32m139 passed[39m[22m[90m (139)[39m
[2m   Start at [22m 14:20:37
[2m   Duration [22m 59.81s[2m (tests 99%, import 1%)[22m
```
- **Lint** (`npm run typecheck`): **PASS** (exit 0, 2296ms)
```text
> specrule@0.6.2 typecheck
> tsc --noEmit
```
- **Build** (`npm run build`): **PASS** (exit 0, 2727ms)
```text
> specrule@0.6.2 build
> tsc -p tsconfig.json
```

<!-- SPECRULE:REVIEW:START -->
### Two-Stage Review Record — 2026-12-19T06:21:43.467Z
- Workspace Fingerprint: `20fd199441025ba8`
- Artifacts Fingerprint: `6f7bc3b93255f8ea`
- Review Tier: `strict` (computed: `strict`, reviewer: `subagent`)
- Stage 1 Spec Compliance: PASS
- Stage 2 Code Quality: PASS
- Notes: Verified STRICT change (5 prod file(s), probe 4 cases / 11 assertions PASS).
<!-- SPECRULE:REVIEW:END -->
