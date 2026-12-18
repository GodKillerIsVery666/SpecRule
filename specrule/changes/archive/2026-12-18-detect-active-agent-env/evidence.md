# Verification Evidence: detect-active-agent-env

<!-- Machine-parsed section: keep headings and PASS/FAIL labels in English -->
### Verification Run — 2026-12-18T11:01:21.315Z
- Spec Validation: PASS (0 issue(s))
- Workspace Fingerprint: `74c31543ed9a477a`
- **Test** (`npm test`): **FAIL** (exit 1, 38737ms)
```text
[36m [2m❯[22m tests/v052-features.test.ts:[2m62:3[22m[39m
    [90m 60|[39m
    [90m 61|[39m describe('v0.5.2: finish.ts RED Conservation Gate, Tasks Pre-check & S…
    [90m 62|[39m   it('[V52] blocks tampered RED assertions in finish with exit 2 unles…
    [90m   |[39m   [31m^[39m
    [90m 63|[39m     [35mconst[39m dir [33m=[39m [34mcreateTempRepo[39m()[33m;[39m
    [90m 64|[39m     const chg = createChange(dir, { id: 'calc-tax', mode: 'full', capa…

[31m[2m⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯[3/3]⎯[22m[39m


[2m Test Files [22m [1m[31m3 failed[39m[22m[2m | [22m[1m[32m14 passed[39m[22m[90m (17)[39m
[2m      Tests [22m [1m[31m3 failed[39m[22m[2m | [22m[1m[32m72 passed[39m[22m[90m (75)[39m
[2m   Start at [22m 19:00:42
[2m   Duration [22m 32.57s[2m (tests 97%, import 1%, transform 1%)[22m
```
- **Lint** (`npm run typecheck`): **PASS** (exit 0, 2805ms)
```text
> specrule@0.5.7 typecheck
> tsc --noEmit
```
- **Build** (`npm run build`): **PASS** (exit 0, 3065ms)
```text
> specrule@0.5.7 build
> tsc -p tsconfig.json
```

<!-- Machine-parsed section: keep headings and PASS/FAIL labels in English -->
### Verification Run — 2026-12-18T11:04:45.595Z
- Spec Validation: PASS (0 issue(s))
- Workspace Fingerprint: `8fdc8c77628f9f28`
- **Test** (`npm test`): **PASS** (exit 0, 32595ms)
```text
 [32m✓[39m tests/v040-features.test.ts [2m([22m[2m5 tests[22m[2m)[22m[33m 27616[2mms[22m[39m
   [32m✓[39m v0.4.0: Ultra-Fast Quick Mode & verify --close Hard Escalation (exit 4) [2m(2)[22m
     [33m[2m✓[22m[39m scaffolds ONLY .specrule.yaml in quick mode and closes cleanly in 1 command (idempotently)[33m 9170[2mms[22m[39m
     [33m[2m✓[22m[39m hard-rejects verify --close with exit code 4 on risk/forbidden paths and auto-upgrades to full mode[33m 6081[2mms[22m[39m
   [32m✓[39m v0.4.0: Optional design.md, Compact <=12-line Phase Cards & Recalibrated Tiers [2m(1)[22m
     [33m[2m✓[22m[39m omits design.md in full mode without warnings, removes scenarioCount>=6 penalty, and writes .review-brief.md on verify[33m 4260[2mms[22m[39m
   [32m✓[39m v0.4.0: Bounded Post-Review Fix Refresh (`verify --refresh-review`) [2m(1)[22m
     [33m[2m✓[22m[39m enforces all 6 hard CLI gates (<=2 files, <=40 lines, <=1x, non-strict, no deleted tests, no strict risk)[33m 5505[2mms[22m[39m
   [32m✓[39m v0.4.0: Active Living Spec Radar (`specrule context` & `spec-index.json`) [2m(1)[22m
     [33m[2m✓[22m[39m indexes archived specs into spec-index.json, excludes it from codeFingerprint, surfaces invariants via `specrule context`, and warns on uncovered edits[33m 2598[2mms[22m[39m

[2m Test Files [22m [1m[32m17 passed[39m[22m[90m (17)[39m
[2m      Tests [22m [1m[32m75 passed[39m[22m[90m (75)[39m
[2m   Start at [22m 19:04:11
[2m   Duration [22m 29.08s[2m (tests 93%, transform 4%, import 3%)[22m
```
- **Lint** (`npm run typecheck`): **PASS** (exit 0, 2516ms)
```text
> specrule@0.5.7 typecheck
> tsc --noEmit
```
- **Build** (`npm run build`): **PASS** (exit 0, 2839ms)
```text
> specrule@0.5.7 build
> tsc -p tsconfig.json
```

<!-- SPECRULE:REVIEW:START -->
### Two-Stage Review Record — 2026-12-18T11:04:47.483Z
- Workspace Fingerprint: `8fdc8c77628f9f28`
- Artifacts Fingerprint: `5aa0b33f7aa44b0c`
- Review Tier: `standard` (computed: `standard`, reviewer: `host`)
- Stage 1 Spec Compliance: PASS
- Stage 2 Code Quality: PASS
- Notes: SECOND_PASS: skipped (0 findings); verified 9 prod file(s), 5 scenario(s) mapped, 5 test(s) added.
<!-- SPECRULE:REVIEW:END -->
