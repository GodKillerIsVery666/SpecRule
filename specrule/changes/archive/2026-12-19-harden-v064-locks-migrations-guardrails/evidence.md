# Verification Evidence: harden-v064-locks-migrations-guardrails

<!-- Machine-parsed section: keep headings and PASS/FAIL labels in English -->
### Verification Run — 2026-12-19T17:55:11.031Z
- Spec Validation: PASS (0 issue(s))
- Workspace Fingerprint: `65484d59b0f46d83`
- **Test** (`npm test`): **PASS** (exit 0, 66983ms)
```text
     [33m[2m✓[22m[39m [W4] merges clean committed worktree branches, rejects dirty worktrees, and aborts merge conflicts cleanly[33m 12714[2mms[22m[39m
     [33m[2m✓[22m[39m [W5] refuses removing a dirty worktree without --force and never creates a root .specrule/ directory[33m 3845[2mms[22m[39m
     [33m[2m✓[22m[39m [S1] syncs local-path and read-only Git spec stores into specrule/.stores/ + specrule/stores.lock without polluting codeFingerprint[33m 2509[2mms[22m[39m
     [33m[2m✓[22m[39m [S2] injects synced external store invariants under store:<name>/ into spec-index.json, context, and new[33m 1631[2mms[22m[39m
     [33m[2m✓[22m[39m [S3] fails closed on uncached update store pull failure while degrading softly on offline context consumption unless storesOnMissing=error[33m 2534[2mms[22m[39m
     [33m[2m✓[22m[39m [S4] reports store health in doctor and rejects illegal path-traversal store names[33m 1778[2mms[22m[39m
     [33m[2m✓[22m[39m [W2] supports --slice end-to-end lifecycle (create/list/status/merge/remove) with isolated slice touchGlobs[33m 8228[2mms[22m[39m
     [33m[2m✓[22m[39m [W4] refuses merging into dirty primary worktree or existing MERGE_HEAD without destroying user merge state[33m 4485[2mms[22m[39m
     [33m[2m✓[22m[39m [W1] detects cross-segment wildcard overlap (src/*/a.ts vs src/b/*.ts) without false negative[33m 1357[2mms[22m[39m
     [33m[2m✓[22m[39m [S1] cleans up stale .stores, stores.lock, and spec-index store:* entries when stores are removed, and handles missing store name safely[33m 1394[2mms[22m[39m

[2m Test Files [22m [1m[32m28 passed[39m[22m[90m (28)[39m
[2m      Tests [22m [1m[32m157 passed[39m[22m[90m (157)[39m
[2m   Start at [22m 01:54:02
[2m   Duration [22m 63.92s[2m (tests 99%, import 1%)[22m
```
- **Lint** (`npm run typecheck`): **PASS** (exit 0, 2243ms)
```text
> specrule@0.6.4 typecheck
> tsc --noEmit
```
- **Build** (`npm run build`): **PASS** (exit 0, 2661ms)
```text
> specrule@0.6.4 build
> tsc -p tsconfig.json
```

### Adversarial Probe Receipt — 2026-12-19T18:01:26.750Z
- Code Fingerprint: `65484d59b0f46d83` (unchanged before/after probe)
- Probe Hash: `1b3f30f1b84718ab` | Cases: 4 | Assertions: 12 | Result: **FAIL** (exit 1, 2938ms)
- Files: specrule/changes/harden-v064-locks-migrations-guardrails/.probes/__sr_probe_adversarial.test.ts
```text
[36m [2m❯[22m specrule/changes/harden-v064-locks-migrations-guardrails/.probes/__sr_probe_adversarial.test.ts:[2m143:94[22m[39m
    [90m141|[39m       writeText(path.join(tmp, 'src/app.ts'), 'export const ok = 1;\n/…
    [90m142|[39m       [35mconst[39m wtRes [33m=[39m [34mcheckForbidGuardrails[39m(tmp[33m,[39m [[32m'src/app.ts'[39m])[33m;[39m
    [90m143|[39m       expect(wtRes.violations.some((v) => v.code === 'GUARDRAIL_VIOLAT…
    [90m   |[39m                                                                                              [31m^[39m
    [90m144|[39m
    [90m145|[39m       [34mwriteText[39m(path[33m.[39m[34mjoin[39m(tmp[33m,[39m [32m'specrule/specs/redos/spec.md'[39m)[33m,[39m

[31m[2m⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯[4/4]⎯[22m[39m


[2m Test Files [22m [1m[31m1 failed[39m[22m[90m (1)[39m
[2m      Tests [22m [1m[31m4 failed[39m[22m[90m (4)[39m
[2m   Start at [22m 02:01:24
[2m   Duration [22m 2.00s[2m (tests 73%, import 16%, transform 10%)[22m
```

### Adversarial Probe Receipt — 2026-12-19T18:05:08.372Z
- Code Fingerprint: `ab2c8471395dce90` (unchanged before/after probe)
- Probe Hash: `1b3f30f1b84718ab` | Cases: 4 | Assertions: 12 | Result: **PASS** (exit 0, 3357ms)
- Files: specrule/changes/harden-v064-locks-migrations-guardrails/.probes/__sr_probe_adversarial.test.ts
```text
[1m[30m[46m RUN [49m[39m[22m [36mv5.1.2 [39m[90mF:/ZcodeProject/SpecRule[39m

 [32m✓[39m specrule/changes/harden-v064-locks-migrations-guardrails/.probes/__sr_probe_adversarial.test.ts [2m([22m[2m4 tests[22m[2m)[22m[33m 2046[2mms[22m[39m
   [32m✓[39m v0.6.4 blind adversarial probes [2m(4)[22m
     [33m[2m✓[22m[39m [H3] fallback cross-capability trace never pollutes contractTests and Invariant deduplicates[33m 673[2mms[22m[39m
     [33m[2m✓[22m[39m [H4] specrule-forbid catches working-tree rules on committed specs, ReDoS ?-quantifiers, and pipe-in-reason rules[33m 1106[2mms[22m[39m

[2m Test Files [22m [1m[32m1 passed[39m[22m[90m (1)[39m
[2m      Tests [22m [1m[32m4 passed[39m[22m[90m (4)[39m
[2m   Start at [22m 02:05:05
[2m   Duration [22m 2.40s[2m (tests 90%, import 5%, transform 4%)[22m
```

### Adversarial Probe Receipt — 2026-12-19T18:05:45.370Z
- Code Fingerprint: `aeb7e862b983372a` (unchanged before/after probe)
- Probe Hash: `1b3f30f1b84718ab` | Cases: 4 | Assertions: 12 | Result: **PASS** (exit 0, 3278ms)
- Files: specrule/changes/harden-v064-locks-migrations-guardrails/.probes/__sr_probe_adversarial.test.ts
```text
[1m[30m[46m RUN [49m[39m[22m [36mv5.1.2 [39m[90mF:/ZcodeProject/SpecRule[39m

 [32m✓[39m specrule/changes/harden-v064-locks-migrations-guardrails/.probes/__sr_probe_adversarial.test.ts [2m([22m[2m4 tests[22m[2m)[22m[33m 2116[2mms[22m[39m
   [32m✓[39m v0.6.4 blind adversarial probes [2m(4)[22m
     [33m[2m✓[22m[39m [H3] fallback cross-capability trace never pollutes contractTests and Invariant deduplicates[33m 713[2mms[22m[39m
     [33m[2m✓[22m[39m [H4] specrule-forbid catches working-tree rules on committed specs, ReDoS ?-quantifiers, and pipe-in-reason rules[33m 1118[2mms[22m[39m

[2m Test Files [22m [1m[32m1 passed[39m[22m[90m (1)[39m
[2m      Tests [22m [1m[32m4 passed[39m[22m[90m (4)[39m
[2m   Start at [22m 02:05:42
[2m   Duration [22m 2.37s[2m (tests 95%, import 3%, transform 2%)[22m
```

<!-- Machine-parsed section: keep headings and PASS/FAIL labels in English -->
### Verification Run — 2026-12-19T18:06:57.424Z
- Spec Validation: PASS (0 issue(s))
- Workspace Fingerprint: `aeb7e862b983372a`
- **Test** (`npm test`): **FAIL** (exit 1, 66744ms)
```text
[36m [2m❯[22m tests/v064-hardening.test.ts:[2m623:85[22m[39m
    [90m621|[39m     const rPipe = specIndexMod.checkForbidGuardrails(h4Repo, ['src/app…
    [90m622|[39m     [34mexpect[39m(rPipe[33m.[39mok)[33m.[39m[34mtoBe[39m([35mfalse[39m)[33m;[39m
    [90m623|[39m     expect(rPipe.violations.filter((v) => v.code === 'GUARDRAIL_VIOLAT…
    [90m   |[39m                                                                                     [31m^[39m
    [90m624|[39m
    [90m625|[39m     [34mwriteFile[39m(

[31m[2m⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯[1/1]⎯[22m[39m


[2m Test Files [22m [1m[31m1 failed[39m[22m[2m | [22m[1m[32m27 passed[39m[22m[90m (28)[39m
[2m      Tests [22m [1m[31m1 failed[39m[22m[2m | [22m[1m[32m157 passed[39m[22m[90m (158)[39m
[2m   Start at [22m 02:05:48
[2m   Duration [22m 63.34s[2m (tests 99%, import 1%)[22m
```
- **Lint** (`npm run typecheck`): **PASS** (exit 0, 2302ms)
```text
> specrule@0.6.4 typecheck
> tsc --noEmit
```
- **Build** (`npm run build`): **PASS** (exit 0, 2772ms)
```text
> specrule@0.6.4 build
> tsc -p tsconfig.json
```

### Adversarial Probe Receipt — 2026-12-19T18:07:39.325Z
- Code Fingerprint: `25d07f3b2e8c927a` (unchanged before/after probe)
- Probe Hash: `1b3f30f1b84718ab` | Cases: 4 | Assertions: 12 | Result: **PASS** (exit 0, 3643ms)
- Files: specrule/changes/harden-v064-locks-migrations-guardrails/.probes/__sr_probe_adversarial.test.ts
```text
[1m[30m[46m RUN [49m[39m[22m [36mv5.1.2 [39m[90mF:/ZcodeProject/SpecRule[39m

 [32m✓[39m specrule/changes/harden-v064-locks-migrations-guardrails/.probes/__sr_probe_adversarial.test.ts [2m([22m[2m4 tests[22m[2m)[22m[33m 2329[2mms[22m[39m
   [32m✓[39m v0.6.4 blind adversarial probes [2m(4)[22m
     [33m[2m✓[22m[39m [H3] fallback cross-capability trace never pollutes contractTests and Invariant deduplicates[33m 788[2mms[22m[39m
     [33m[2m✓[22m[39m [H4] specrule-forbid catches working-tree rules on committed specs, ReDoS ?-quantifiers, and pipe-in-reason rules[33m 1237[2mms[22m[39m

[2m Test Files [22m [1m[32m1 passed[39m[22m[90m (1)[39m
[2m      Tests [22m [1m[32m4 passed[39m[22m[90m (4)[39m
[2m   Start at [22m 02:07:36
[2m   Duration [22m 2.69s[2m (tests 92%, import 4%, transform 4%)[22m
```

<!-- Machine-parsed section: keep headings and PASS/FAIL labels in English -->
### Verification Run — 2026-12-19T18:08:52.491Z
- Spec Validation: PASS (0 issue(s))
- Workspace Fingerprint: `25d07f3b2e8c927a`
- **Test** (`npm test`): **PASS** (exit 0, 67841ms)
```text
     [33m[2m✓[22m[39m [W4] merges clean committed worktree branches, rejects dirty worktrees, and aborts merge conflicts cleanly[33m 13530[2mms[22m[39m
     [33m[2m✓[22m[39m [W5] refuses removing a dirty worktree without --force and never creates a root .specrule/ directory[33m 4104[2mms[22m[39m
     [33m[2m✓[22m[39m [S1] syncs local-path and read-only Git spec stores into specrule/.stores/ + specrule/stores.lock without polluting codeFingerprint[33m 2548[2mms[22m[39m
     [33m[2m✓[22m[39m [S2] injects synced external store invariants under store:<name>/ into spec-index.json, context, and new[33m 1738[2mms[22m[39m
     [33m[2m✓[22m[39m [S3] fails closed on uncached update store pull failure while degrading softly on offline context consumption unless storesOnMissing=error[33m 2635[2mms[22m[39m
     [33m[2m✓[22m[39m [S4] reports store health in doctor and rejects illegal path-traversal store names[33m 1951[2mms[22m[39m
     [33m[2m✓[22m[39m [W2] supports --slice end-to-end lifecycle (create/list/status/merge/remove) with isolated slice touchGlobs[33m 8373[2mms[22m[39m
     [33m[2m✓[22m[39m [W4] refuses merging into dirty primary worktree or existing MERGE_HEAD without destroying user merge state[33m 4458[2mms[22m[39m
     [33m[2m✓[22m[39m [W1] detects cross-segment wildcard overlap (src/*/a.ts vs src/b/*.ts) without false negative[33m 1468[2mms[22m[39m
     [33m[2m✓[22m[39m [S1] cleans up stale .stores, stores.lock, and spec-index store:* entries when stores are removed, and handles missing store name safely[33m 1495[2mms[22m[39m

[2m Test Files [22m [1m[32m28 passed[39m[22m[90m (28)[39m
[2m      Tests [22m [1m[32m158 passed[39m[22m[90m (158)[39m
[2m   Start at [22m 02:07:42
[2m   Duration [22m 64.50s[2m (tests 99%, import 1%)[22m
```
- **Lint** (`npm run typecheck`): **PASS** (exit 0, 2425ms)
```text
> specrule@0.6.4 typecheck
> tsc --noEmit
```
- **Build** (`npm run build`): **PASS** (exit 0, 2687ms)
```text
> specrule@0.6.4 build
> tsc -p tsconfig.json
```

<!-- SPECRULE:REVIEW:START -->
### Two-Stage Review Record — 2026-12-19T18:08:54.661Z
- Workspace Fingerprint: `25d07f3b2e8c927a`
- Artifacts Fingerprint: `21d083436a14cd65`
- Review Tier: `strict` (computed: `strict`, reviewer: `subagent`)
- Stage 1 Spec Compliance: PASS
- Stage 2 Code Quality: PASS
- Notes: Verified STRICT change (14 prod file(s), probe 4 cases / 12 assertions PASS).
<!-- SPECRULE:REVIEW:END -->
