# Verification Evidence: add-local-stealth-mode

<!-- Machine-parsed section: keep headings and PASS/FAIL labels in English -->
### Verification Run — 2026-12-18T10:07:11.947Z
- Spec Validation: PASS (0 issue(s))
- Workspace Fingerprint: `da6230ab3bc8066e`
- **Test** (`npm test`): **PASS** (exit 0, 28123ms)
```text
 [32m✓[39m tests/v040-features.test.ts [2m([22m[2m5 tests[22m[2m)[22m[33m 24271[2mms[22m[39m
   [32m✓[39m v0.4.0: Ultra-Fast Quick Mode & verify --close Hard Escalation (exit 4) [2m(2)[22m
     [33m[2m✓[22m[39m scaffolds ONLY .specrule.yaml in quick mode and closes cleanly in 1 command (idempotently)[33m 7843[2mms[22m[39m
     [33m[2m✓[22m[39m hard-rejects verify --close with exit code 4 on risk/forbidden paths and auto-upgrades to full mode[33m 5528[2mms[22m[39m
   [32m✓[39m v0.4.0: Optional design.md, Compact <=12-line Phase Cards & Recalibrated Tiers [2m(1)[22m
     [33m[2m✓[22m[39m omits design.md in full mode without warnings, removes scenarioCount>=6 penalty, and writes .review-brief.md on verify[33m 3983[2mms[22m[39m
   [32m✓[39m v0.4.0: Bounded Post-Review Fix Refresh (`verify --refresh-review`) [2m(1)[22m
     [33m[2m✓[22m[39m enforces all 6 hard CLI gates (<=2 files, <=40 lines, <=1x, non-strict, no deleted tests, no strict risk)[33m 4824[2mms[22m[39m
   [32m✓[39m v0.4.0: Active Living Spec Radar (`specrule context` & `spec-index.json`) [2m(1)[22m
     [33m[2m✓[22m[39m indexes archived specs into spec-index.json, excludes it from codeFingerprint, surfaces invariants via `specrule context`, and warns on uncovered edits[33m 2091[2mms[22m[39m

[2m Test Files [22m [1m[32m16 passed[39m[22m[90m (16)[39m
[2m      Tests [22m [1m[32m69 passed[39m[22m[90m (69)[39m
[2m   Start at [22m 18:06:42
[2m   Duration [22m 24.97s[2m (tests 98%, import 1%, transform 1%)[22m
```
- **Lint** (`npm run typecheck`): **PASS** (exit 0, 2306ms)
```text
> specrule@0.5.6 typecheck
> tsc --noEmit
```
- **Build** (`npm run build`): **PASS** (exit 0, 2571ms)
```text
> specrule@0.5.6 build
> tsc -p tsconfig.json
```

### Adversarial Probe Receipt — 2026-12-18T10:11:13.111Z
- Code Fingerprint: `da6230ab3bc8066e` (unchanged before/after probe)
- Probe Hash: `827007f9a511da66` | Cases: 4 | Assertions: 11 | Result: **FAIL** (exit 1, 4984ms)
- Files: specrule/changes/add-local-stealth-mode/.probes/__sr_probe_adversarial.test.ts
```text
[36m [2m❯[22m specrule/changes/add-local-stealth-mode/.probes/__sr_probe_adversarial.test.ts:[2m110:115[22m[39m
    [90m108|[39m     expect(settingsRaw.includes('echo user-hook') && !settingsRaw.incl…
    [90m109|[39m     expect(excludeAfter.includes('my-secret.tmp') && !excludeAfter.inc…
    [90m110|[39m     expect({ ruleExists: fs.existsSync(path.join(repo, ruleRel)), stat…
    [90m   |[39m                                                                                                                   [31m^[39m
    [90m111|[39m   })[33m;[39m
    [90m112|[39m

[31m[2m⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯[1/1]⎯[22m[39m


[2m Test Files [22m [1m[31m1 failed[39m[22m[90m (1)[39m
[2m      Tests [22m [1m[31m1 failed[39m[22m[2m | [22m[1m[32m3 passed[39m[22m[90m (4)[39m
[2m   Start at [22m 18:11:09
[2m   Duration [22m 3.91s[2m (tests 91%, import 5%, transform 3%)[22m
```

### Adversarial Probe Receipt — 2026-12-18T10:12:37.648Z
- Code Fingerprint: `025e80cc53accebe` (unchanged before/after probe)
- Probe Hash: `827007f9a511da66` | Cases: 4 | Assertions: 11 | Result: **FAIL** (exit 1, 4951ms)
- Files: specrule/changes/add-local-stealth-mode/.probes/__sr_probe_adversarial.test.ts
```text
[36m [2m❯[22m specrule/changes/add-local-stealth-mode/.probes/__sr_probe_adversarial.test.ts:[2m110:115[22m[39m
    [90m108|[39m     expect(settingsRaw.includes('echo user-hook') && !settingsRaw.incl…
    [90m109|[39m     expect(excludeAfter.includes('my-secret.tmp') && !excludeAfter.inc…
    [90m110|[39m     expect({ ruleExists: fs.existsSync(path.join(repo, ruleRel)), stat…
    [90m   |[39m                                                                                                                   [31m^[39m
    [90m111|[39m   })[33m;[39m
    [90m112|[39m

[31m[2m⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯[1/1]⎯[22m[39m


[2m Test Files [22m [1m[31m1 failed[39m[22m[90m (1)[39m
[2m      Tests [22m [1m[31m1 failed[39m[22m[2m | [22m[1m[32m3 passed[39m[22m[90m (4)[39m
[2m   Start at [22m 18:12:33
[2m   Duration [22m 3.93s[2m (tests 96%, import 2%, transform 2%)[22m
```

<!-- Machine-parsed section: keep headings and PASS/FAIL labels in English -->
### Verification Run — 2026-12-18T10:14:18.572Z
- Spec Validation: PASS (0 issue(s))
- Workspace Fingerprint: `05a98c17c8d835d8`
- **Test** (`npm test`): **PASS** (exit 0, 28160ms)
```text
 [32m✓[39m tests/v040-features.test.ts [2m([22m[2m5 tests[22m[2m)[22m[33m 24320[2mms[22m[39m
   [32m✓[39m v0.4.0: Ultra-Fast Quick Mode & verify --close Hard Escalation (exit 4) [2m(2)[22m
     [33m[2m✓[22m[39m scaffolds ONLY .specrule.yaml in quick mode and closes cleanly in 1 command (idempotently)[33m 7442[2mms[22m[39m
     [33m[2m✓[22m[39m hard-rejects verify --close with exit code 4 on risk/forbidden paths and auto-upgrades to full mode[33m 6035[2mms[22m[39m
   [32m✓[39m v0.4.0: Optional design.md, Compact <=12-line Phase Cards & Recalibrated Tiers [2m(1)[22m
     [33m[2m✓[22m[39m omits design.md in full mode without warnings, removes scenarioCount>=6 penalty, and writes .review-brief.md on verify[33m 3966[2mms[22m[39m
   [32m✓[39m v0.4.0: Bounded Post-Review Fix Refresh (`verify --refresh-review`) [2m(1)[22m
     [33m[2m✓[22m[39m enforces all 6 hard CLI gates (<=2 files, <=40 lines, <=1x, non-strict, no deleted tests, no strict risk)[33m 4882[2mms[22m[39m
   [32m✓[39m v0.4.0: Active Living Spec Radar (`specrule context` & `spec-index.json`) [2m(1)[22m
     [33m[2m✓[22m[39m indexes archived specs into spec-index.json, excludes it from codeFingerprint, surfaces invariants via `specrule context`, and warns on uncovered edits[33m 1992[2mms[22m[39m

[2m Test Files [22m [1m[32m16 passed[39m[22m[90m (16)[39m
[2m      Tests [22m [1m[32m70 passed[39m[22m[90m (70)[39m
[2m   Start at [22m 18:13:48
[2m   Duration [22m 24.91s[2m (tests 98%, import 1%, transform 1%)[22m
```
- **Lint** (`npm run typecheck`): **PASS** (exit 0, 2153ms)
```text
> specrule@0.5.6 typecheck
> tsc --noEmit
```
- **Build** (`npm run build`): **PASS** (exit 0, 2625ms)
```text
> specrule@0.5.6 build
> tsc -p tsconfig.json
```

### Adversarial Probe Receipt — 2026-12-18T10:14:25.251Z
- Code Fingerprint: `05a98c17c8d835d8` (unchanged before/after probe)
- Probe Hash: `827007f9a511da66` | Cases: 4 | Assertions: 11 | Result: **FAIL** (exit 1, 5141ms)
- Files: specrule/changes/add-local-stealth-mode/.probes/__sr_probe_adversarial.test.ts
```text
[36m [2m❯[22m specrule/changes/add-local-stealth-mode/.probes/__sr_probe_adversarial.test.ts:[2m110:115[22m[39m
    [90m108|[39m     expect(settingsRaw.includes('echo user-hook') && !settingsRaw.incl…
    [90m109|[39m     expect(excludeAfter.includes('my-secret.tmp') && !excludeAfter.inc…
    [90m110|[39m     expect({ ruleExists: fs.existsSync(path.join(repo, ruleRel)), stat…
    [90m   |[39m                                                                                                                   [31m^[39m
    [90m111|[39m   })[33m;[39m
    [90m112|[39m

[31m[2m⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯[1/1]⎯[22m[39m


[2m Test Files [22m [1m[31m1 failed[39m[22m[90m (1)[39m
[2m      Tests [22m [1m[31m1 failed[39m[22m[2m | [22m[1m[32m3 passed[39m[22m[90m (4)[39m
[2m   Start at [22m 18:14:21
[2m   Duration [22m 3.97s[2m (tests 98%, import 1%, transform 1%)[22m
```

<!-- SPECRULE:REVIEW:START -->
### Two-Stage Review Record — 2026-12-18T10:15:00.687Z
- Workspace Fingerprint: `05a98c17c8d835d8`
- Artifacts Fingerprint: `858b1688f2791f45`
- Review Tier: `strict` (computed: `strict`, reviewer: `subagent`)
- Stage 1 Spec Compliance: PASS
- Stage 2 Code Quality: PASS
- Notes: Verified STRICT change (probe spec-gap adjudicated: UNSPECIFIED: Fixed real P0 tracked-rule deletion bug in uninstallToolAdapters and added regression test; remaining line-110 git status is the probe own pre-existing untracked .claude/settings.local.json which must be preserved after removing SpecRule exclude block.).
<!-- SPECRULE:REVIEW:END -->

<!-- Machine-parsed section: keep headings and PASS/FAIL labels in English -->
### Verification Run — 2026-12-18T10:14:59.129Z
- Spec Validation: PASS (0 issue(s))
- Workspace Fingerprint: `05a98c17c8d835d8`
- **Test** (`npm test`): **PASS** (exit 0, 28068ms)
```text
 [32m✓[39m tests/v040-features.test.ts [2m([22m[2m5 tests[22m[2m)[22m[33m 24004[2mms[22m[39m
   [32m✓[39m v0.4.0: Ultra-Fast Quick Mode & verify --close Hard Escalation (exit 4) [2m(2)[22m
     [33m[2m✓[22m[39m scaffolds ONLY .specrule.yaml in quick mode and closes cleanly in 1 command (idempotently)[33m 7512[2mms[22m[39m
     [33m[2m✓[22m[39m hard-rejects verify --close with exit code 4 on risk/forbidden paths and auto-upgrades to full mode[33m 5610[2mms[22m[39m
   [32m✓[39m v0.4.0: Optional design.md, Compact <=12-line Phase Cards & Recalibrated Tiers [2m(1)[22m
     [33m[2m✓[22m[39m omits design.md in full mode without warnings, removes scenarioCount>=6 penalty, and writes .review-brief.md on verify[33m 3867[2mms[22m[39m
   [32m✓[39m v0.4.0: Bounded Post-Review Fix Refresh (`verify --refresh-review`) [2m(1)[22m
     [33m[2m✓[22m[39m enforces all 6 hard CLI gates (<=2 files, <=40 lines, <=1x, non-strict, no deleted tests, no strict risk)[33m 4864[2mms[22m[39m
   [32m✓[39m v0.4.0: Active Living Spec Radar (`specrule context` & `spec-index.json`) [2m(1)[22m
     [33m[2m✓[22m[39m indexes archived specs into spec-index.json, excludes it from codeFingerprint, surfaces invariants via `specrule context`, and warns on uncovered edits[33m 2148[2mms[22m[39m

[2m Test Files [22m [1m[32m16 passed[39m[22m[90m (16)[39m
[2m      Tests [22m [1m[32m70 passed[39m[22m[90m (70)[39m
[2m   Start at [22m 18:14:29
[2m   Duration [22m 24.56s[2m (tests 98%, import 1%)[22m
```
- **Lint** (`npm run typecheck`): **PASS** (exit 0, 2272ms)
```text
> specrule@0.5.6 typecheck
> tsc --noEmit
```
- **Build** (`npm run build`): **PASS** (exit 0, 2685ms)
```text
> specrule@0.5.6 build
> tsc -p tsconfig.json
```

