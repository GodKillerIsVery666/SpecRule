# Verification Evidence: harden-v061-python-probe-and-worktree-red

<!-- Machine-parsed section: keep headings and PASS/FAIL labels in English -->
### Verification Run — 2026-12-19T03:12:57.853Z
- Spec Validation: PASS (0 issue(s))
- Workspace Fingerprint: `965bf5046f6234b5`
- **Test** (`npm test`): **PASS** (exit 0, 60176ms)
```text
     [33m[2m✓[22m[39m [W4] merges clean committed worktree branches, rejects dirty worktrees, and aborts merge conflicts cleanly[33m 11039[2mms[22m[39m
     [33m[2m✓[22m[39m [W5] refuses removing a dirty worktree without --force and never creates a root .specrule/ directory[33m 3409[2mms[22m[39m
     [33m[2m✓[22m[39m [S1] syncs local-path and read-only Git spec stores into specrule/.stores/ + specrule/stores.lock without polluting codeFingerprint[33m 2303[2mms[22m[39m
     [33m[2m✓[22m[39m [S2] injects synced external store invariants under store:<name>/ into spec-index.json, context, and new[33m 1479[2mms[22m[39m
     [33m[2m✓[22m[39m [S3] fails closed on uncached update store pull failure while degrading softly on offline context consumption unless storesOnMissing=error[33m 2332[2mms[22m[39m
     [33m[2m✓[22m[39m [S4] reports store health in doctor and rejects illegal path-traversal store names[33m 1752[2mms[22m[39m
     [33m[2m✓[22m[39m [W2] supports --slice end-to-end lifecycle (create/list/status/merge/remove) with isolated slice touchGlobs[33m 7669[2mms[22m[39m
     [33m[2m✓[22m[39m [W4] refuses merging into dirty primary worktree or existing MERGE_HEAD without destroying user merge state[33m 4015[2mms[22m[39m
     [33m[2m✓[22m[39m [W1] detects cross-segment wildcard overlap (src/*/a.ts vs src/b/*.ts) without false negative[33m 1451[2mms[22m[39m
     [33m[2m✓[22m[39m [S1] cleans up stale .stores, stores.lock, and spec-index store:* entries when stores are removed, and handles missing store name safely[33m 1436[2mms[22m[39m

[2m Test Files [22m [1m[32m24 passed[39m[22m[90m (24)[39m
[2m      Tests [22m [1m[32m137 passed[39m[22m[90m (137)[39m
[2m   Start at [22m 11:11:55
[2m   Duration [22m 57.17s[2m (tests 98%, import 1%, transform 1%)[22m
```
- **Lint** (`npm run typecheck`): **PASS** (exit 0, 2232ms)
```text
> specrule@0.6.1 typecheck
> tsc --noEmit
```
- **Build** (`npm run build`): **PASS** (exit 0, 2664ms)
```text
> specrule@0.6.1 build
> tsc -p tsconfig.json
```

### Adversarial Probe Receipt — 2026-12-19T03:18:30.119Z
- Code Fingerprint: `965bf5046f6234b5` (unchanged before/after probe)
- Probe Hash: `592293c8652b445d` | Cases: 4 | Assertions: 11 | Result: **FAIL** (exit 1, 3853ms)
- Files: specrule/changes/harden-v061-python-probe-and-worktree-red/.probes/__sr_probe_adversarial.test.ts
```text
[36m [2m❯[22m specrule/changes/harden-v061-python-probe-and-worktree-red/.probes/__sr_probe_adversarial.test.ts:[2m47:8[22m[39m
    [90m 45|[39m       [34mup[39m([32m'TestS1Boundary'[39m)[33m.[39m[34mincludes[39m([32m'S1'[39m)[33m,[39m
    [90m 46|[39m       up('TestInvariantS1').includes('INVARIANT') && up('TestInvariant…
    [90m 47|[39m     ])[33m.[39m[34mtoEqual[39m([[35mtrue[39m[33m,[39m [35mtrue[39m[33m,[39m [35mtrue[39m[33m,[39m [35mtrue[39m[33m,[39m [35mtrue[39m])[33m;[39m
    [90m   |[39m        [31m^[39m
    [90m 48|[39m
    [90m 49|[39m     expect([up('InvariantX').includes('INVARIANT'), up('invariants').i…

[31m[2m⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯[1/1]⎯[22m[39m


[2m Test Files [22m [1m[31m1 failed[39m[22m[90m (1)[39m
[2m      Tests [22m [1m[31m1 failed[39m[22m[2m | [22m[1m[32m3 passed[39m[22m[90m (4)[39m
[2m   Start at [22m 11:18:27
[2m   Duration [22m 2.91s[2m (tests 76%, import 15%, transform 9%)[22m
```

### Adversarial Probe Receipt — 2026-12-19T03:19:23.482Z
- Code Fingerprint: `7bf1c77b5a07b655` (unchanged before/after probe)
- Probe Hash: `592293c8652b445d` | Cases: 4 | Assertions: 11 | Result: **FAIL** (exit 1, 3459ms)
- Files: specrule/changes/harden-v061-python-probe-and-worktree-red/.probes/__sr_probe_adversarial.test.ts
```text
[36m [2m❯[22m specrule/changes/harden-v061-python-probe-and-worktree-red/.probes/__sr_probe_adversarial.test.ts:[2m66:21[22m[39m
    [90m 64|[39m         }
    [90m 65|[39m       }
    [90m 66|[39m       expect(codes).toEqual(['PROBE_TAG_UNSPECIFIED', 'PROBE_TAG_UNSPE…
    [90m   |[39m                     [31m^[39m
    [90m 67|[39m     } [35mfinally[39m {
    [90m 68|[39m       fs[33m.[39m[34mrmSync[39m(tmp[33m,[39m { recursive[33m:[39m [35mtrue[39m[33m,[39m force[33m:[39m [35mtrue[39m })[33m;[39m

[31m[2m⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯[1/1]⎯[22m[39m


[2m Test Files [22m [1m[31m1 failed[39m[22m[90m (1)[39m
[2m      Tests [22m [1m[31m1 failed[39m[22m[2m | [22m[1m[32m3 passed[39m[22m[90m (4)[39m
[2m   Start at [22m 11:19:20
[2m   Duration [22m 2.55s[2m (tests 93%, transform 4%, import 3%)[22m
```

### Adversarial Probe Receipt — 2026-12-19T03:20:34.485Z
- Code Fingerprint: `9b4c46ed0cab07ed` (unchanged before/after probe)
- Probe Hash: `5a23c347e8c44e6d` | Cases: 4 | Assertions: 11 | Result: **PASS** (exit 0, 3176ms)
- Files: specrule/changes/harden-v061-python-probe-and-worktree-red/.probes/__sr_probe_adversarial.test.ts
```text
[1m[30m[46m RUN [49m[39m[22m [36mv5.1.2 [39m[90mF:/ZcodeProject/SpecRule[39m

 [32m✓[39m specrule/changes/harden-v061-python-probe-and-worktree-red/.probes/__sr_probe_adversarial.test.ts [2m([22m[2m4 tests[22m[2m)[22m[33m 1955[2mms[22m[39m
   [32m✓[39m Adversarial blind probes for harden-v061-python-probe-and-worktree-red [2m(4)[22m
     [33m[2m✓[22m[39m [F2] Python importlib loader handles dotted/hyphenated names, @dataclass, 0/1/2/5 exits, and zero __pycache__[33m 762[2mms[22m[39m
     [33m[2m✓[22m[39m [F4] recordRedReceipt blocks slice worktrees, allows ordinary developer worktrees, and counts colon-inline Python asserts[33m 1158[2mms[22m[39m

[2m Test Files [22m [1m[32m1 passed[39m[22m[90m (1)[39m
[2m      Tests [22m [1m[32m4 passed[39m[22m[90m (4)[39m
[2m   Start at [22m 11:20:32
[2m   Duration [22m 2.23s[2m (tests 93%, import 4%, transform 3%)[22m
```

<!-- Machine-parsed section: keep headings and PASS/FAIL labels in English -->
### Verification Run — 2026-12-19T03:22:01.651Z
- Spec Validation: PASS (0 issue(s))
- Workspace Fingerprint: `9b4c46ed0cab07ed`
- **Test** (`npm test`): **PASS** (exit 0, 60199ms)
```text
     [33m[2m✓[22m[39m [W4] merges clean committed worktree branches, rejects dirty worktrees, and aborts merge conflicts cleanly[33m 10578[2mms[22m[39m
     [33m[2m✓[22m[39m [W5] refuses removing a dirty worktree without --force and never creates a root .specrule/ directory[33m 3354[2mms[22m[39m
     [33m[2m✓[22m[39m [S1] syncs local-path and read-only Git spec stores into specrule/.stores/ + specrule/stores.lock without polluting codeFingerprint[33m 2324[2mms[22m[39m
     [33m[2m✓[22m[39m [S2] injects synced external store invariants under store:<name>/ into spec-index.json, context, and new[33m 1572[2mms[22m[39m
     [33m[2m✓[22m[39m [S3] fails closed on uncached update store pull failure while degrading softly on offline context consumption unless storesOnMissing=error[33m 2463[2mms[22m[39m
     [33m[2m✓[22m[39m [S4] reports store health in doctor and rejects illegal path-traversal store names[33m 1686[2mms[22m[39m
     [33m[2m✓[22m[39m [W2] supports --slice end-to-end lifecycle (create/list/status/merge/remove) with isolated slice touchGlobs[33m 7779[2mms[22m[39m
     [33m[2m✓[22m[39m [W4] refuses merging into dirty primary worktree or existing MERGE_HEAD without destroying user merge state[33m 4129[2mms[22m[39m
     [33m[2m✓[22m[39m [W1] detects cross-segment wildcard overlap (src/*/a.ts vs src/b/*.ts) without false negative[33m 1419[2mms[22m[39m
     [33m[2m✓[22m[39m [S1] cleans up stale .stores, stores.lock, and spec-index store:* entries when stores are removed, and handles missing store name safely[33m 1484[2mms[22m[39m

[2m Test Files [22m [1m[32m24 passed[39m[22m[90m (24)[39m
[2m      Tests [22m [1m[32m137 passed[39m[22m[90m (137)[39m
[2m   Start at [22m 11:20:59
[2m   Duration [22m 57.13s[2m (tests 99%, import 1%)[22m
```
- **Lint** (`npm run typecheck`): **PASS** (exit 0, 2109ms)
```text
> specrule@0.6.1 typecheck
> tsc --noEmit
```
- **Build** (`npm run build`): **PASS** (exit 0, 2694ms)
```text
> specrule@0.6.1 build
> tsc -p tsconfig.json
```

<!-- SPECRULE:REVIEW:START -->
### Two-Stage Review Record — 2026-12-19T03:22:03.172Z
- Workspace Fingerprint: `9b4c46ed0cab07ed`
- Artifacts Fingerprint: `88af684df10ddb8b`
- Review Tier: `strict` (computed: `strict`, reviewer: `subagent`)
- Stage 1 Spec Compliance: PASS
- Stage 2 Code Quality: PASS
- Notes: Verified STRICT change (6 prod file(s), probe 4 cases / 11 assertions PASS).
<!-- SPECRULE:REVIEW:END -->
