# Verification Evidence: v0140-p6-neg-coverage-hygiene-and-probes

<!-- Machine-parsed section: keep headings and PASS/FAIL labels in English -->
### Verification Run — 2026-12-30T11:27:05.360Z
- Spec Validation: PASS (0 issue(s))
- Workspace Fingerprint: `4b0e654a4bdaa544`
- **Test** (`npm test`): **PASS** (exit 0, 124927ms)
```text
     [33m[2m✓[22m[39m [S1] allows managed-block writes inside repos under symlinked OS/workspace ancestor dirs while still blocking in-repo deep symlinks[33m 1198[2mms[22m[39m
     [33m[2m✓[22m[39m [S2] allows trusted-base targeted RED specialization (cargo/vitest/pytest/go) with shell:false while blocking untrusted repos and injection/config flags[33m 4313[2mms[22m[39m
     [33m[2m✓[22m[39m [S3] tolerates benign additive top-level helpers (TS/Rust) and new describe blocks after RED while strictly blocking shadowing, hooks, and wrappers[33m 7739[2mms[22m[39m
     [33m[2m✓[22m[39m [S4] recognizes Chinese quick micro-spec scenario headings (`#### 场景 [S1]:`) without false MISSING_SCENARIO warnings[33m 3099[2mms[22m[39m
     [33m[2m✓[22m[39m [S5] echoes --allow-no-red waiver in STRICT PROBE_EVIDENCE_REQUIRED Next command hint without prematurely persisting waiver[33m 9827[2mms[22m[39m
     [33m[2m✓[22m[39m [S1] [S2] [S3] [S4] [S5] locks all 17 blind-probe regressions (decoy .git, out-of-boundary root, symlinked vitest RCE, Go ./... wildcard, describe default-arg / Python globals / Go init / TS return-type helper, Chinese duplicate/traceability, and shell-safe waiver echo)[33m 5063[2mms[22m[39m
 [32m✓[39m tests/verify-and-diff.test.ts [2m([22m[2m6 tests[22m[2m)[22m[33m 18637[2mms[22m[39m
   [32m✓[39m diff preview, content-tree fingerprinting & deterministic verifier [2m(6)[22m
     [33m[2m✓[22m[39m executes verification commands, rejects zero-command runs, and enforces streaming hang detection + CPU liveness + maxTimeoutMs[33m 15402[2mms[22m[39m
     [33m[2m✓[22m[39m content-tree fingerprint survives git add, git commit, and tasks.md checkoff, yet catches Chinese filename, spec, config, and non-Git edits[33m 2945[2mms[22m[39m

[2m Test Files [22m [1m[32m119 passed[39m[22m[90m (119)[39m
[2m      Tests [22m [1m[32m589 passed[39m[22m[2m | [22m[33m5 skipped[39m[90m (594)[39m
[2m   Start at [22m 19:24:58
[2m   Duration [22m 120.45s[2m (tests 98%, import 2%)[22m
```
- **Lint** (`npm run typecheck`): **PASS** (exit 0, 2787ms)
```text
> specrule@0.13.1 typecheck
> tsc --noEmit
```
- **Build** (`npm run build`): **PASS** (exit 0, 3985ms)
```text
> specrule@0.13.1 build
> tsc -p tsconfig.json
```

<!-- SPECRULE:REVIEW:START -->
### Two-Stage Review Record — 2026-12-30T11:27:37.486Z
- Workspace Fingerprint: `4b0e654a4bdaa544`
- Artifacts Fingerprint: `cca582f4f5a2521d`
- Review Tier: `standard` (computed: `standard`, reviewer: `host`)
- Stage 1 Spec Compliance: PASS
- Stage 2 Code Quality: PASS
- Notes: SECOND_PASS: skipped (0 findings); verified 9 prod file(s), 5 scenario(s) mapped, 5 test(s) added.
<!-- SPECRULE:REVIEW:END -->
