# Verification Evidence: v0105-legacy-syntax-longevity-and-multimodule-snippets

### Adversarial Probe Receipt — 2026-12-23T09:42:35.498Z
- Code Fingerprint: `470f7db4c2c9df2a` (unchanged before/after probe)
- Probe Hash: `48d1fdc33e49f3e3` | Cases: 4 | Assertions: 11 | Result: **PASS** (exit 0, 3721ms)
- Files: specrule/changes/v0105-legacy-syntax-longevity-and-multimodule-snippets/.probes/__sr_probe_v0105_blind_audit.test.ts
```text
[1m[30m[46m RUN [49m[39m[22m [36mv5.1.2 [39m[90mF:/ZcodeProject/SpecRule[39m

 [32m✓[39m specrule/changes/v0105-legacy-syntax-longevity-and-multimodule-snippets/.probes/__sr_probe_v0105_blind_audit.test.ts [2m([22m[2m4 tests[22m[2m)[22m[32m 64[2mms[22m[39m

[2m Test Files [22m [1m[32m1 passed[39m[22m[90m (1)[39m
[2m      Tests [22m [1m[32m4 passed[39m[22m[90m (4)[39m
[2m   Start at [22m 17:42:33
[2m   Duration [22m 1.91s[2m (import 54%, transform 42%, tests 4%, worker 1%)[22m
```

<!-- Machine-parsed section: keep headings and PASS/FAIL labels in English -->
### Verification Run — 2026-12-23T09:46:17.557Z
- Spec Validation: PASS (0 issue(s))
- Workspace Fingerprint: `3ebbd551116ad8a3`
- **Test** (`npm test`): **PASS** (exit 0, 196346ms)
```text
     [33m[2m✓[22m[39m [S1] [S2] [S3] [S4] [S5] locks all 17 blind-probe regressions (decoy .git, out-of-boundary root, symlinked vitest RCE, Go ./... wildcard, describe default-arg / Python globals / Go init / TS return-type helper, Chinese duplicate/traceability, and shell-safe waiver echo)[33m 9944[2mms[22m[39m
 [32m✓[39m tests/verify-and-diff.test.ts [2m([22m[2m6 tests[22m[2m)[22m[33m 23643[2mms[22m[39m
   [32m✓[39m diff preview, content-tree fingerprinting & deterministic verifier [2m(6)[22m
     [33m[2m✓[22m[39m previews Delta Spec merge diffs against existing living specs without mutating files[33m 492[2mms[22m[39m
     [33m[2m✓[22m[39m executes verification commands, rejects zero-command runs, and enforces streaming hang detection + CPU liveness + maxTimeoutMs[33m 17091[2mms[22m[39m
     [33m[2m✓[22m[39m content-tree fingerprint survives git add, git commit, and tasks.md checkoff, yet catches Chinese filename, spec, config, and non-Git edits[33m 5982[2mms[22m[39m
 [32m✓[39m tests/v0105-legacy-syntax-longevity.test.ts [2m([22m[2m4 tests[22m[2m)[22m[33m 106369[2mms[22m[39m
   [32m✓[39m v0.10.5 legacy syntax hardening, Week-3 longevity guards & multi-module manual-cmd advisor [2m(4)[22m
     [33m[2m✓[22m[39m [S3] passes 30-consecutive-archive Week-3 longevity stress test with bounded context injection, deduplicated invariants, preserved contractTests, and read-only doctor bloat warning[33m 102807[2mms[22m[39m
     [33m[2m✓[22m[39m [S4] generates read-only copy-paste multi-module manual-cmd YAML snippets (Maven, Gradle, C#, C++) without touching config.yaml or false-triggering single-module repos[33m 3524[2mms[22m[39m

[2m Test Files [22m [1m[32m70 passed[39m[22m[90m (70)[39m
[2m      Tests [22m [1m[32m346 passed[39m[22m[2m | [22m[33m5 skipped[39m[90m (351)[39m
[2m   Start at [22m 17:42:57
[2m   Duration [22m 188.98s[2m (tests 99%, import 1%)[22m
```
- **Lint** (`npm run typecheck`): **PASS** (exit 0, 4783ms)
```text
> specrule@0.10.5 typecheck
> tsc --noEmit
```
- **Build** (`npm run build`): **PASS** (exit 0, 6294ms)
```text
> specrule@0.10.5 build
> tsc -p tsconfig.json
```

### Adversarial Probe Receipt — 2026-12-23T09:46:24.571Z
- Code Fingerprint: `3ebbd551116ad8a3` (unchanged before/after probe)
- Probe Hash: `48d1fdc33e49f3e3` | Cases: 4 | Assertions: 11 | Result: **PASS** (exit 0, 2229ms)
- Files: specrule/changes/v0105-legacy-syntax-longevity-and-multimodule-snippets/.probes/__sr_probe_v0105_blind_audit.test.ts
```text
[1m[30m[46m RUN [49m[39m[22m [36mv5.1.2 [39m[90mF:/ZcodeProject/SpecRule[39m

 [32m✓[39m specrule/changes/v0105-legacy-syntax-longevity-and-multimodule-snippets/.probes/__sr_probe_v0105_blind_audit.test.ts [2m([22m[2m4 tests[22m[2m)[22m[32m 58[2mms[22m[39m

[2m Test Files [22m [1m[32m1 passed[39m[22m[90m (1)[39m
[2m      Tests [22m [1m[32m4 passed[39m[22m[90m (4)[39m
[2m   Start at [22m 17:46:23
[2m   Duration [22m 571ms[2m (import 46%, transform 35%, tests 16%, worker 2%)[22m
```

<!-- SPECRULE:REVIEW:START -->
### Two-Stage Review Record — 2026-12-23T09:47:30.330Z
- Workspace Fingerprint: `3ebbd551116ad8a3`
- Artifacts Fingerprint: `9083b91091c304a6`
- Review Tier: `standard` (computed: `standard`, reviewer: `host`)
- Stage 1 Spec Compliance: PASS
- Stage 2 Code Quality: PASS
- Notes: Independent blind audit found 12 real defects (5 P0, 4 P1, 3 P2), all fixed; unmodified blind probe flipped 4/4 FAIL to 4/4 PASS (48d1fdc33e49f3e3) and promoted; Roundtable v75 (Opus 5.6 x Fable 5.2 x Neon) unanimous GO.
<!-- SPECRULE:REVIEW:END -->
