# Verification Evidence: harden-v068-verify-red-adapter-fp

### Adversarial Probe Receipt — 2026-12-20T16:01:57.992Z
- Code Fingerprint: `8fb2ca683e91a3c5` (unchanged before/after probe)
- Probe Hash: `2837a2ce84c7e5a3` | Cases: 2 | Assertions: 7 | Result: **PASS** (exit 0, 2886ms)
- Files: specrule/changes/harden-v068-verify-red-adapter-fp/.probes/__sr_probe_v068.test.ts
```text
[1m[30m[46m RUN [49m[39m[22m [36mv5.1.2 [39m[90mF:/ZcodeProject/SpecRule[39m

 [32m✓[39m specrule/changes/harden-v068-verify-red-adapter-fp/.probes/__sr_probe_v068.test.ts [2m([22m[2m2 tests[22m[2m)[22m[32m 17[2mms[22m[39m

[2m Test Files [22m [1m[32m1 passed[39m[22m[90m (1)[39m
[2m      Tests [22m [1m[32m2 passed[39m[22m[90m (2)[39m
[2m   Start at [22m 00:01:56
[2m   Duration [22m 1.32s[2m (import 55%, transform 43%, tests 2%, worker 1%)[22m
```

<!-- Machine-parsed section: keep headings and PASS/FAIL labels in English -->
### Verification Run — 2026-12-20T16:04:43.734Z
- Spec Validation: PASS (0 issue(s))
- Workspace Fingerprint: `8fb2ca683e91a3c5`
- **Test** (`npm test`): **PASS** (exit 0, 105991ms)
```text
     [33m[2m✓[22m[39m [W5] refuses removing a dirty worktree without --force and never creates a root .specrule/ directory[33m 5679[2mms[22m[39m
     [33m[2m✓[22m[39m [S1] syncs local-path and read-only Git spec stores into specrule/.stores/ + specrule/stores.lock without polluting codeFingerprint[33m 4544[2mms[22m[39m
     [33m[2m✓[22m[39m [S2] injects synced external store invariants under store:<name>/ into spec-index.json, context, and new[33m 2876[2mms[22m[39m
     [33m[2m✓[22m[39m [S3] fails closed on uncached update store pull failure while degrading softly on offline context consumption unless storesOnMissing=error[33m 4098[2mms[22m[39m
     [33m[2m✓[22m[39m [S4] reports store health in doctor and rejects illegal path-traversal store names[33m 3114[2mms[22m[39m
     [33m[2m✓[22m[39m [S5] caps total CLI subcommands at <=23 and documents host-agnostic parallel subagent protocol in skills[33m 341[2mms[22m[39m
     [33m[2m✓[22m[39m [W2] supports --slice end-to-end lifecycle (create/list/status/merge/remove) with isolated slice touchGlobs[33m 11847[2mms[22m[39m
     [33m[2m✓[22m[39m [W4] refuses merging into dirty primary worktree or existing MERGE_HEAD without destroying user merge state[33m 6807[2mms[22m[39m
     [33m[2m✓[22m[39m [W1] detects cross-segment wildcard overlap (src/*/a.ts vs src/b/*.ts) without false negative[33m 2504[2mms[22m[39m
     [33m[2m✓[22m[39m [S1] cleans up stale .stores, stores.lock, and spec-index store:* entries when stores are removed, and handles missing store name safely[33m 2785[2mms[22m[39m

[2m Test Files [22m [1m[32m33 passed[39m[22m[90m (33)[39m
[2m      Tests [22m [1m[32m188 passed[39m[22m[90m (188)[39m
[2m   Start at [22m 00:02:54
[2m   Duration [22m 100.14s[2m (tests 99%, import 1%)[22m
```
- **Lint** (`npm run typecheck`): **PASS** (exit 0, 3901ms)
```text
> specrule@0.6.8 typecheck
> tsc --noEmit
```
- **Build** (`npm run build`): **PASS** (exit 0, 4693ms)
```text
> specrule@0.6.8 build
> tsc -p tsconfig.json
```

<!-- SPECRULE:REVIEW:START -->
### Two-Stage Review Record — 2026-12-20T16:05:03.787Z
- Workspace Fingerprint: `8fb2ca683e91a3c5`
- Artifacts Fingerprint: `85777f804969c12c`
- Review Tier: `strict` (computed: `strict`, reviewer: `subagent`)
- Stage 1 Spec Compliance: PASS
- Stage 2 Code Quality: PASS
- Notes: Independent blind adversarial subagent (85 probes across Z1/Y1/AA1/Z2b/AC4/AC5) exposed 13 real bugs (6 P0 + 4 P1 + 3 P2); all 13 fixed and re-verified 85/85 DEFENDED (0 BREACHED), r2 0/6 bypasses, 33 test files / 188 tests green.
<!-- SPECRULE:REVIEW:END -->
