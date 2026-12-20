# Verification Evidence: harden-v065-escalation-i18n-trace

<!-- Machine-parsed section: keep headings and PASS/FAIL labels in English -->
### Verification Run — 2026-12-20T03:26:25.704Z
- Spec Validation: PASS (0 issue(s))
- Workspace Fingerprint: `fadd3ad6772b35b3`
- **Test** (`npm test`): **FAIL** (exit 1, 68549ms)
```text
[36m [2m❯[22m tests/v065-hardening.test.ts:[2m371:73[22m[39m
    [90m369|[39m     )[33m;[39m
    [90m370|[39m     installToolAdapters({ projectRoot: dirA, config: cfgA, tools: ['cl…
    [90m371|[39m     expect(fs.existsSync(path.join(dirA, '.claude', 'commands', 'sr'))…
    [90m   |[39m                                                                         [31m^[39m
    [90m372|[39m
    [90m373|[39m     [34muninstallToolAdapters[39m(dirA[33m,[39m { purgeSpecs[33m:[39m [35mtrue[39m })[33m;[39m

[31m[2m⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯[2/2]⎯[22m[39m


[2m Test Files [22m [1m[31m1 failed[39m[22m[2m | [22m[1m[32m28 passed[39m[22m[90m (29)[39m
[2m      Tests [22m [1m[31m2 failed[39m[22m[2m | [22m[1m[32m162 passed[39m[22m[90m (164)[39m
[2m   Start at [22m 11:25:15
[2m   Duration [22m 65.39s[2m (tests 99%, import 1%)[22m
```
- **Lint** (`npm run typecheck`): **PASS** (exit 0, 2088ms)
```text
> specrule@0.6.5 typecheck
> tsc --noEmit
```
- **Build** (`npm run build`): **PASS** (exit 0, 2483ms)
```text
> specrule@0.6.5 build
> tsc -p tsconfig.json
```

<!-- Machine-parsed section: keep headings and PASS/FAIL labels in English -->
### Verification Run — 2026-12-20T03:31:59.520Z
- Spec Validation: PASS (0 issue(s))
- Workspace Fingerprint: `afb72d0a4f68ed74`
- **Test** (`npm test`): **PASS** (exit 0, 69408ms)
```text
     [33m[2m✓[22m[39m [W4] merges clean committed worktree branches, rejects dirty worktrees, and aborts merge conflicts cleanly[33m 14136[2mms[22m[39m
     [33m[2m✓[22m[39m [W5] refuses removing a dirty worktree without --force and never creates a root .specrule/ directory[33m 3835[2mms[22m[39m
     [33m[2m✓[22m[39m [S1] syncs local-path and read-only Git spec stores into specrule/.stores/ + specrule/stores.lock without polluting codeFingerprint[33m 2516[2mms[22m[39m
     [33m[2m✓[22m[39m [S2] injects synced external store invariants under store:<name>/ into spec-index.json, context, and new[33m 1626[2mms[22m[39m
     [33m[2m✓[22m[39m [S3] fails closed on uncached update store pull failure while degrading softly on offline context consumption unless storesOnMissing=error[33m 2595[2mms[22m[39m
     [33m[2m✓[22m[39m [S4] reports store health in doctor and rejects illegal path-traversal store names[33m 1856[2mms[22m[39m
     [33m[2m✓[22m[39m [W2] supports --slice end-to-end lifecycle (create/list/status/merge/remove) with isolated slice touchGlobs[33m 8432[2mms[22m[39m
     [33m[2m✓[22m[39m [W4] refuses merging into dirty primary worktree or existing MERGE_HEAD without destroying user merge state[33m 4398[2mms[22m[39m
     [33m[2m✓[22m[39m [W1] detects cross-segment wildcard overlap (src/*/a.ts vs src/b/*.ts) without false negative[33m 1472[2mms[22m[39m
     [33m[2m✓[22m[39m [S1] cleans up stale .stores, stores.lock, and spec-index store:* entries when stores are removed, and handles missing store name safely[33m 1336[2mms[22m[39m

[2m Test Files [22m [1m[32m29 passed[39m[22m[90m (29)[39m
[2m      Tests [22m [1m[32m164 passed[39m[22m[90m (164)[39m
[2m   Start at [22m 11:30:48
[2m   Duration [22m 66.20s[2m (tests 99%, import 1%)[22m
```
- **Lint** (`npm run typecheck`): **PASS** (exit 0, 2098ms)
```text
> specrule@0.6.5 typecheck
> tsc --noEmit
```
- **Build** (`npm run build`): **PASS** (exit 0, 2738ms)
```text
> specrule@0.6.5 build
> tsc -p tsconfig.json
```

### Adversarial Probe Receipt — 2026-12-20T03:40:19.547Z
- Code Fingerprint: `afb72d0a4f68ed74` (unchanged before/after probe)
- Probe Hash: `f98ee994a768a6f6` | Cases: 4 | Assertions: 6 | Result: **FAIL** (exit 1, 5659ms)
- Files: specrule/changes/harden-v065-escalation-i18n-trace/.probes/__sr_probe_v065_adversarial.test.ts
```text
    [90m145|[39m         fallbackMtimeDays: getChangeStaleDays(root, 'st-corrupt', nowM…
    [90m146|[39m       }).toEqual({ futureDays: 0, fallbackCreatedDays: 30, fallbackMti…
    [90m   |[39m          [31m^[39m
    [90m147|[39m     })[33m;[39m
    [90m148|[39m   })[33m;[39m
[90m [2m❯[22m withTempDir specrule/changes/harden-v065-escalation-i18n-trace/.probes/__sr_probe_v065_adversarial.test.ts:[2m18:22[22m[39m
[90m [2m❯[22m specrule/changes/harden-v065-escalation-i18n-trace/.probes/__sr_probe_v065_adversarial.test.ts:[2m120:11[22m[39m

[31m[2m⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯[4/4]⎯[22m[39m


[2m Test Files [22m [1m[31m1 failed[39m[22m[90m (1)[39m
[2m      Tests [22m [1m[31m4 failed[39m[22m[90m (4)[39m
[2m   Start at [22m 11:40:14
[2m   Duration [22m 4.64s[2m (tests 74%, import 16%, transform 10%)[22m
```

### Adversarial Probe Receipt — 2026-12-20T03:42:52.851Z
- Code Fingerprint: `e56c2053ebc5fbca` (unchanged before/after probe)
- Probe Hash: `f98ee994a768a6f6` | Cases: 4 | Assertions: 6 | Result: **PASS** (exit 0, 5183ms)
- Files: specrule/changes/harden-v065-escalation-i18n-trace/.probes/__sr_probe_v065_adversarial.test.ts
```text
[1m[30m[46m RUN [49m[39m[22m [36mv5.1.2 [39m[90mF:/ZcodeProject/SpecRule[39m

 [32m✓[39m specrule/changes/harden-v065-escalation-i18n-trace/.probes/__sr_probe_v065_adversarial.test.ts [2m([22m[2m4 tests[22m[2m)[22m[33m 3418[2mms[22m[39m
   [32m✓[39m v0.6.5 blind adversarial probe [2m(4)[22m
     [33m[2m✓[22m[39m [S1] [S2] quick escalation migrates multiline invariants cleanly, strips stale mode hint, blocks blank waiver, and aligns risk classifier[33m 3242[2mms[22m[39m

[2m Test Files [22m [1m[32m1 passed[39m[22m[90m (1)[39m
[2m      Tests [22m [1m[32m4 passed[39m[22m[90m (4)[39m
[2m   Start at [22m 11:42:48
[2m   Duration [22m 4.09s[2m (tests 87%, import 7%, transform 6%)[22m
```

<!-- Machine-parsed section: keep headings and PASS/FAIL labels in English -->
### Verification Run — 2026-12-20T03:44:30.857Z
- Spec Validation: PASS (0 issue(s))
- Workspace Fingerprint: `ca403c75585f57b7`
- **Test** (`npm test`): **PASS** (exit 0, 71799ms)
```text
     [33m[2m✓[22m[39m [W4] merges clean committed worktree branches, rejects dirty worktrees, and aborts merge conflicts cleanly[33m 15496[2mms[22m[39m
     [33m[2m✓[22m[39m [W5] refuses removing a dirty worktree without --force and never creates a root .specrule/ directory[33m 3979[2mms[22m[39m
     [33m[2m✓[22m[39m [S1] syncs local-path and read-only Git spec stores into specrule/.stores/ + specrule/stores.lock without polluting codeFingerprint[33m 2595[2mms[22m[39m
     [33m[2m✓[22m[39m [S2] injects synced external store invariants under store:<name>/ into spec-index.json, context, and new[33m 1727[2mms[22m[39m
     [33m[2m✓[22m[39m [S3] fails closed on uncached update store pull failure while degrading softly on offline context consumption unless storesOnMissing=error[33m 2598[2mms[22m[39m
     [33m[2m✓[22m[39m [S4] reports store health in doctor and rejects illegal path-traversal store names[33m 1859[2mms[22m[39m
     [33m[2m✓[22m[39m [W2] supports --slice end-to-end lifecycle (create/list/status/merge/remove) with isolated slice touchGlobs[33m 8625[2mms[22m[39m
     [33m[2m✓[22m[39m [W4] refuses merging into dirty primary worktree or existing MERGE_HEAD without destroying user merge state[33m 4621[2mms[22m[39m
     [33m[2m✓[22m[39m [W1] detects cross-segment wildcard overlap (src/*/a.ts vs src/b/*.ts) without false negative[33m 1567[2mms[22m[39m
     [33m[2m✓[22m[39m [S1] cleans up stale .stores, stores.lock, and spec-index store:* entries when stores are removed, and handles missing store name safely[33m 1506[2mms[22m[39m

[2m Test Files [22m [1m[32m30 passed[39m[22m[90m (30)[39m
[2m      Tests [22m [1m[32m168 passed[39m[22m[90m (168)[39m
[2m   Start at [22m 11:43:16
[2m   Duration [22m 68.49s[2m (tests 99%, import 1%)[22m
```
- **Lint** (`npm run typecheck`): **PASS** (exit 0, 2393ms)
```text
> specrule@0.6.5 typecheck
> tsc --noEmit
```
- **Build** (`npm run build`): **PASS** (exit 0, 2992ms)
```text
> specrule@0.6.5 build
> tsc -p tsconfig.json
```

### Adversarial Probe Receipt — 2026-12-20T03:44:55.276Z
- Code Fingerprint: `ca403c75585f57b7` (unchanged before/after probe)
- Probe Hash: `f98ee994a768a6f6` | Cases: 4 | Assertions: 6 | Result: **PASS** (exit 0, 4986ms)
- Files: specrule/changes/harden-v065-escalation-i18n-trace/.probes/__sr_probe_v065_adversarial.test.ts
```text
[1m[30m[46m RUN [49m[39m[22m [36mv5.1.2 [39m[90mF:/ZcodeProject/SpecRule[39m

 [32m✓[39m specrule/changes/harden-v065-escalation-i18n-trace/.probes/__sr_probe_v065_adversarial.test.ts [2m([22m[2m4 tests[22m[2m)[22m[33m 3575[2mms[22m[39m
   [32m✓[39m v0.6.5 blind adversarial probe [2m(4)[22m
     [33m[2m✓[22m[39m [S1] [S2] quick escalation migrates multiline invariants cleanly, strips stale mode hint, blocks blank waiver, and aligns risk classifier[33m 3387[2mms[22m[39m

[2m Test Files [22m [1m[32m1 passed[39m[22m[90m (1)[39m
[2m      Tests [22m [1m[32m4 passed[39m[22m[90m (4)[39m
[2m   Start at [22m 11:44:51
[2m   Duration [22m 3.91s[2m (tests 95%, import 3%, transform 2%)[22m
```

<!-- SPECRULE:REVIEW:START -->
### Two-Stage Review Record — 2026-12-20T03:44:55.808Z
- Workspace Fingerprint: `ca403c75585f57b7`
- Artifacts Fingerprint: `19fa29b17a9e2d29`
- Review Tier: `strict` (computed: `strict`, reviewer: `subagent`)
- Stage 1 Spec Compliance: PASS
- Stage 2 Code Quality: PASS
- Notes: 盲测对抗探针初跑抓获10处真实生产缺陷（中间符号链接越界删外部目录、Python转义三引号/非docstring表达式/多行装饰器skip绕过、升档句号提示/多行不变量/跨行HTML注释、损坏时间戳/YAML回退死代码及3处静态边界），已全部修复并原样复跑4/4探针PASS且固化为永久回归测试。
<!-- SPECRULE:REVIEW:END -->
