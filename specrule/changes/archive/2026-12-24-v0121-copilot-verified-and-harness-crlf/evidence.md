# Verification Evidence: v0121-copilot-verified-and-harness-crlf

<!-- Machine-parsed section: keep headings and PASS/FAIL labels in English -->
### Verification Run — 2026-12-24T05:17:19.457Z
- Spec Validation: PASS (0 issue(s))
- Workspace Fingerprint: `9c68e9516c3f50b1`
- **Test** (`npm test`): **FAIL** (exit 1, 197956ms)
```text
[36m [2m❯[22m tests/v0106-npm-gui-sandbox-slim.test.ts:[2m110:45[22m[39m
    [90m108|[39m       // Honesty guard: unverified GUI adapters MUST remain community …
    [90m109|[39m       // (qoder completed Level-2 verification on Qoder 0.6.11 and was…
    [90m110|[39m       expect(getToolById(toolId)?.maturity).toBe(toolId === 'qoder' ? …
    [90m   |[39m                                             [31m^[39m
    [90m111|[39m     }
    [90m112|[39m

[31m[2m⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯[1/1]⎯[22m[39m


[2m Test Files [22m [1m[31m1 failed[39m[22m[2m | [22m[1m[32m87 passed[39m[22m[90m (88)[39m
[2m      Tests [22m [1m[31m1 failed[39m[22m[2m | [22m[1m[32m410 passed[39m[22m[2m | [22m[33m5 skipped[39m[90m (416)[39m
[2m   Start at [22m 13:13:57
[2m   Duration [22m 192.17s[2m (tests 99%, import 1%)[22m
```
- **Lint** (`npm run typecheck`): **PASS** (exit 0, 4119ms)
```text
> specrule@0.12.1 typecheck
> tsc --noEmit
```
- **Build** (`npm run build`): **PASS** (exit 0, 5399ms)
```text
> specrule@0.12.1 build
> tsc -p tsconfig.json
```

<!-- Machine-parsed section: keep headings and PASS/FAIL labels in English -->
### Verification Run — 2026-12-24T05:21:35.983Z
- Spec Validation: PASS (0 issue(s))
- Workspace Fingerprint: `7a67e09aef8c0800`
- **Test** (`npm test`): **PASS** (exit 0, 193151ms)
```text
   [32m✓[39m diff preview, content-tree fingerprinting & deterministic verifier [2m(6)[22m
     [33m[2m✓[22m[39m executes verification commands, rejects zero-command runs, and enforces streaming hang detection + CPU liveness + maxTimeoutMs[33m 16970[2mms[22m[39m
     [33m[2m✓[22m[39m content-tree fingerprint survives git add, git commit, and tasks.md checkoff, yet catches Chinese filename, spec, config, and non-Git edits[33m 5749[2mms[22m[39m
 [32m✓[39m tests/v0120-post-compaction-eval.test.ts [2m([22m[2m1 test[22m[2m)[22m[33m 89247[2mms[22m[39m
   [32m✓[39m v0.12.0 black-box CLI post-compaction deterministic behavioral evaluation [2m(1)[22m
     [33m[2m✓[22m[39m [S4] executes scripts/eval-post-compaction.mjs across all 5 adversarial scenarios with 0 false positives[33m 89236[2mms[22m[39m
 [32m✓[39m tests/v0105-legacy-syntax-longevity.test.ts [2m([22m[2m4 tests[22m[2m)[22m[33m 115351[2mms[22m[39m
   [32m✓[39m v0.10.5 legacy syntax hardening, Week-3 longevity guards & multi-module manual-cmd advisor [2m(4)[22m
     [33m[2m✓[22m[39m [S3] passes 30-consecutive-archive Week-3 longevity stress test with bounded context injection, deduplicated invariants, preserved contractTests, and read-only doctor bloat warning[33m 111459[2mms[22m[39m
     [33m[2m✓[22m[39m [S4] generates read-only copy-paste multi-module manual-cmd YAML snippets (Maven, Gradle, C#, C++) without touching config.yaml or false-triggering single-module repos[33m 3865[2mms[22m[39m

[2m Test Files [22m [1m[32m88 passed[39m[22m[90m (88)[39m
[2m      Tests [22m [1m[32m411 passed[39m[22m[2m | [22m[33m5 skipped[39m[90m (416)[39m
[2m   Start at [22m 13:18:16
[2m   Duration [22m 186.80s[2m (tests 99%, import 1%)[22m
```
- **Lint** (`npm run typecheck`): **PASS** (exit 0, 5626ms)
```text
> specrule@0.12.1 typecheck
> tsc --noEmit
```
- **Build** (`npm run build`): **PASS** (exit 0, 7152ms)
```text
> specrule@0.12.1 build
> tsc -p tsconfig.json
```

<!-- Machine-parsed section: keep headings and PASS/FAIL labels in English -->
### Verification Run — 2026-12-24T05:26:36.580Z
- Spec Validation: PASS (0 issue(s))
- Workspace Fingerprint: `fee0bd62e7d9307c`
- **Test** (`npm test`): **PASS** (exit 0, 202291ms)
```text
     [33m[2m✓[22m[39m previews Delta Spec merge diffs against existing living specs without mutating files[33m 308[2mms[22m[39m
     [33m[2m✓[22m[39m executes verification commands, rejects zero-command runs, and enforces streaming hang detection + CPU liveness + maxTimeoutMs[33m 19527[2mms[22m[39m
     [33m[2m✓[22m[39m content-tree fingerprint survives git add, git commit, and tasks.md checkoff, yet catches Chinese filename, spec, config, and non-Git edits[33m 6208[2mms[22m[39m
 [32m✓[39m tests/v0120-post-compaction-eval.test.ts [2m([22m[2m1 test[22m[2m)[22m[33m 95904[2mms[22m[39m
   [32m✓[39m v0.12.0 black-box CLI post-compaction deterministic behavioral evaluation [2m(1)[22m
     [33m[2m✓[22m[39m [S4] executes scripts/eval-post-compaction.mjs across all 5 adversarial scenarios with 0 false positives[33m 95900[2mms[22m[39m
 [32m✓[39m tests/v0105-legacy-syntax-longevity.test.ts [2m([22m[2m4 tests[22m[2m)[22m[33m 123105[2mms[22m[39m
   [32m✓[39m v0.10.5 legacy syntax hardening, Week-3 longevity guards & multi-module manual-cmd advisor [2m(4)[22m
     [33m[2m✓[22m[39m [S3] passes 30-consecutive-archive Week-3 longevity stress test with bounded context injection, deduplicated invariants, preserved contractTests, and read-only doctor bloat warning[33m 119157[2mms[22m[39m
     [33m[2m✓[22m[39m [S4] generates read-only copy-paste multi-module manual-cmd YAML snippets (Maven, Gradle, C#, C++) without touching config.yaml or false-triggering single-module repos[33m 3921[2mms[22m[39m

[2m Test Files [22m [1m[32m88 passed[39m[22m[90m (88)[39m
[2m      Tests [22m [1m[32m412 passed[39m[22m[2m | [22m[33m5 skipped[39m[90m (417)[39m
[2m   Start at [22m 13:23:09
[2m   Duration [22m 194.80s[2m (tests 99%, import 1%)[22m
```
- **Lint** (`npm run typecheck`): **PASS** (exit 0, 5391ms)
```text
> specrule@0.12.1 typecheck
> tsc --noEmit
```
- **Build** (`npm run build`): **PASS** (exit 0, 6975ms)
```text
> specrule@0.12.1 build
> tsc -p tsconfig.json
```

<!-- SPECRULE:REVIEW:START -->
### Two-Stage Review Record — 2026-12-24T05:26:42.145Z
- Workspace Fingerprint: `fee0bd62e7d9307c`
- Artifacts Fingerprint: `408f74c63bbbb584`
- Review Tier: `standard` (computed: `standard`, reviewer: `host`)
- Stage 1 Spec Compliance: PASS
- Stage 2 Code Quality: PASS
- Notes: SECOND_PASS: skipped (0 findings); verified 9 prod file(s), 2 scenario(s) mapped, 3 test(s) added.
<!-- SPECRULE:REVIEW:END -->
