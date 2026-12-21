# Verification Evidence: fix-v069-live-friction-macos-ci

### Adversarial Probe Receipt — 2026-12-21T02:10:10.473Z
- Code Fingerprint: `6389f87b0ce1842a` (unchanged before/after probe)
- Probe Hash: `b1f129c9a63406da` | Cases: 2 | Assertions: 4 | Result: **PASS** (exit 0, 3280ms)
- Files: specrule/changes/fix-v069-live-friction-macos-ci/.probes/__sr_probe_v069.test.ts
```text
[1m[30m[46m RUN [49m[39m[22m [36mv5.1.2 [39m[90mF:/ZcodeProject/SpecRule[39m

 [32m✓[39m specrule/changes/fix-v069-live-friction-macos-ci/.probes/__sr_probe_v069.test.ts [2m([22m[2m2 tests[22m[2m)[22m[32m 23[2mms[22m[39m

[2m Test Files [22m [1m[32m1 passed[39m[22m[90m (1)[39m
[2m      Tests [22m [1m[32m2 passed[39m[22m[90m (2)[39m
[2m   Start at [22m 10:10:08
[2m   Duration [22m 1.46s[2m (import 56%, transform 42%, tests 2%, worker 1%)[22m
```

<!-- Machine-parsed section: keep headings and PASS/FAIL labels in English -->
### Verification Run — 2026-12-21T02:12:20.141Z
- Spec Validation: PASS (0 issue(s))
- Workspace Fingerprint: `6389f87b0ce1842a`
- **Test** (`npm test`): **FAIL** (exit 1, 119546ms)
```text
[31m⎯⎯⎯⎯⎯⎯⎯[39m[1m[41m Failed Tests 1 [49m[22m[31m⎯⎯⎯⎯⎯⎯⎯[39m

[41m[1m FAIL [22m[49m tests/v066-hardening.test.ts[2m > [22mv0.6.6 hardening — --refresh-review full-gate zero-side-effect & PreToolUse hook[2m > [22m[S1] blocks post-review spec/living-spec tamper, unmapped scenario, Python test deletion, deleted RED receipt, and legacy v1 snapshots with zero file mutation while allowing bounded fix + tasks ticking
[31m[1mTestTimeoutError[22m: Test timed out in 60000ms.
If this is a long-running test, pass a timeout value as the last argument or configure it globally with "testTimeout".[39m
[36m [2m❯[22m tests/v066-hardening.test.ts:[2m56:3[22m[39m


[31m[2m⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯[1/1]⎯[22m[39m


[2m Test Files [22m [1m[31m1 failed[39m[22m[2m | [22m[1m[32m33 passed[39m[22m[90m (34)[39m
[2m      Tests [22m [1m[31m1 failed[39m[22m[2m | [22m[1m[32m193 passed[39m[22m[90m (194)[39m
[2m   Start at [22m 10:10:17
[2m   Duration [22m 113.09s[2m (tests 99%, import 1%)[22m
```
- **Lint** (`npm run typecheck`): **PASS** (exit 0, 4245ms)
```text
> specrule@0.6.9 typecheck
> tsc --noEmit
```
- **Build** (`npm run build`): **PASS** (exit 0, 5218ms)
```text
> specrule@0.6.9 build
> tsc -p tsconfig.json
```

### Adversarial Probe Receipt — 2026-12-21T02:14:10.310Z
- Code Fingerprint: `275d9867ab97ab7f` (unchanged before/after probe)
- Probe Hash: `b1f129c9a63406da` | Cases: 2 | Assertions: 4 | Result: **PASS** (exit 0, 2174ms)
- Files: specrule/changes/fix-v069-live-friction-macos-ci/.probes/__sr_probe_v069.test.ts
```text
[1m[30m[46m RUN [49m[39m[22m [36mv5.1.2 [39m[90mF:/ZcodeProject/SpecRule[39m

 [32m✓[39m specrule/changes/fix-v069-live-friction-macos-ci/.probes/__sr_probe_v069.test.ts [2m([22m[2m2 tests[22m[2m)[22m[32m 24[2mms[22m[39m

[2m Test Files [22m [1m[32m1 passed[39m[22m[90m (1)[39m
[2m      Tests [22m [1m[32m2 passed[39m[22m[90m (2)[39m
[2m   Start at [22m 10:14:09
[2m   Duration [22m 479ms[2m (import 56%, transform 30%, tests 10%, worker 3%)[22m
```

<!-- Machine-parsed section: keep headings and PASS/FAIL labels in English -->
### Verification Run — 2026-12-21T02:16:17.281Z
- Spec Validation: PASS (0 issue(s))
- Workspace Fingerprint: `275d9867ab97ab7f`
- **Test** (`npm test`): **FAIL** (exit 1, 117196ms)
```text
[31m⎯⎯⎯⎯⎯⎯⎯[39m[1m[41m Failed Tests 1 [49m[22m[31m⎯⎯⎯⎯⎯⎯⎯[39m

[41m[1m FAIL [22m[49m tests/v066-hardening.test.ts[2m > [22mv0.6.6 hardening — --refresh-review full-gate zero-side-effect & PreToolUse hook[2m > [22m[S1] blocks post-review spec/living-spec tamper, unmapped scenario, Python test deletion, deleted RED receipt, and legacy v1 snapshots with zero file mutation while allowing bounded fix + tasks ticking
[31m[1mTestTimeoutError[22m: Test timed out in 60000ms.
If this is a long-running test, pass a timeout value as the last argument or configure it globally with "testTimeout".[39m
[36m [2m❯[22m tests/v066-hardening.test.ts:[2m56:3[22m[39m


[31m[2m⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯[1/1]⎯[22m[39m


[2m Test Files [22m [1m[31m1 failed[39m[22m[2m | [22m[1m[32m33 passed[39m[22m[90m (34)[39m
[2m      Tests [22m [1m[31m1 failed[39m[22m[2m | [22m[1m[32m193 passed[39m[22m[90m (194)[39m
[2m   Start at [22m 10:14:17
[2m   Duration [22m 110.67s[2m (tests 98%, transform 1%, import 1%)[22m
```
- **Lint** (`npm run typecheck`): **PASS** (exit 0, 4121ms)
```text
> specrule@0.6.9 typecheck
> tsc --noEmit
```
- **Build** (`npm run build`): **PASS** (exit 0, 5035ms)
```text
> specrule@0.6.9 build
> tsc -p tsconfig.json
```

### Adversarial Probe Receipt — 2026-12-21T02:17:15.228Z
- Code Fingerprint: `f196879af5b54b93` (unchanged before/after probe)
- Probe Hash: `b1f129c9a63406da` | Cases: 2 | Assertions: 4 | Result: **PASS** (exit 0, 2170ms)
- Files: specrule/changes/fix-v069-live-friction-macos-ci/.probes/__sr_probe_v069.test.ts
```text
[1m[30m[46m RUN [49m[39m[22m [36mv5.1.2 [39m[90mF:/ZcodeProject/SpecRule[39m

 [32m✓[39m specrule/changes/fix-v069-live-friction-macos-ci/.probes/__sr_probe_v069.test.ts [2m([22m[2m2 tests[22m[2m)[22m[32m 26[2mms[22m[39m

[2m Test Files [22m [1m[32m1 passed[39m[22m[90m (1)[39m
[2m      Tests [22m [1m[32m2 passed[39m[22m[90m (2)[39m
[2m   Start at [22m 10:17:14
[2m   Duration [22m 496ms[2m (import 56%, transform 29%, tests 10%, worker 4%)[22m
```

<!-- Machine-parsed section: keep headings and PASS/FAIL labels in English -->
### Verification Run — 2026-12-21T02:19:20.188Z
- Spec Validation: PASS (0 issue(s))
- Workspace Fingerprint: `f196879af5b54b93`
- **Test** (`npm test`): **PASS** (exit 0, 114880ms)
```text
     [33m[2m✓[22m[39m [W5] refuses removing a dirty worktree without --force and never creates a root .specrule/ directory[33m 9006[2mms[22m[39m
     [33m[2m✓[22m[39m [S1] syncs local-path and read-only Git spec stores into specrule/.stores/ + specrule/stores.lock without polluting codeFingerprint[33m 5268[2mms[22m[39m
     [33m[2m✓[22m[39m [S2] injects synced external store invariants under store:<name>/ into spec-index.json, context, and new[33m 3142[2mms[22m[39m
     [33m[2m✓[22m[39m [S3] fails closed on uncached update store pull failure while degrading softly on offline context consumption unless storesOnMissing=error[33m 4519[2mms[22m[39m
     [33m[2m✓[22m[39m [S4] reports store health in doctor and rejects illegal path-traversal store names[33m 3327[2mms[22m[39m
     [33m[2m✓[22m[39m [S5] caps total CLI subcommands at <=23 and documents host-agnostic parallel subagent protocol in skills[33m 334[2mms[22m[39m
     [33m[2m✓[22m[39m [W2] supports --slice end-to-end lifecycle (create/list/status/merge/remove) with isolated slice touchGlobs[33m 12921[2mms[22m[39m
     [33m[2m✓[22m[39m [W4] refuses merging into dirty primary worktree or existing MERGE_HEAD without destroying user merge state[33m 7757[2mms[22m[39m
     [33m[2m✓[22m[39m [W1] detects cross-segment wildcard overlap (src/*/a.ts vs src/b/*.ts) without false negative[33m 2801[2mms[22m[39m
     [33m[2m✓[22m[39m [S1] cleans up stale .stores, stores.lock, and spec-index store:* entries when stores are removed, and handles missing store name safely[33m 3106[2mms[22m[39m

[2m Test Files [22m [1m[32m34 passed[39m[22m[90m (34)[39m
[2m      Tests [22m [1m[32m194 passed[39m[22m[90m (194)[39m
[2m   Start at [22m 10:17:22
[2m   Duration [22m 108.19s[2m (tests 99%, import 1%)[22m
```
- **Lint** (`npm run typecheck`): **PASS** (exit 0, 4271ms)
```text
> specrule@0.6.9 typecheck
> tsc --noEmit
```
- **Build** (`npm run build`): **PASS** (exit 0, 5175ms)
```text
> specrule@0.6.9 build
> tsc -p tsconfig.json
```

<!-- SPECRULE:REVIEW:START -->
### Two-Stage Review Record — 2026-12-21T02:19:59.543Z
- Workspace Fingerprint: `f196879af5b54b93`
- Artifacts Fingerprint: `701ffeb8fba62f10`
- Review Tier: `standard` (computed: `standard`, reviewer: `subagent`)
- Stage 1 Spec Compliance: PASS
- Stage 2 Code Quality: PASS
- Notes: Independent blind adversarial subagent (37 probes across S1-S5) exposed 23 issues (17 root causes); all 23 fixed and re-verified 37/37 DEFENDED (0 BREACHED), v0.6.8 80/80 DEFENDED, 34 test files / 194 tests green.
<!-- SPECRULE:REVIEW:END -->
