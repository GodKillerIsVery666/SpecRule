# Verification Evidence: v0131-w8-longrun-ux-precision

<!-- Machine-parsed section: keep headings and PASS/FAIL labels in English -->
### Verification Run — 2026-12-28T10:53:22.156Z
- Spec Validation: PASS (0 issue(s))
- Workspace Fingerprint: `d361799d2d67ea1c`
- **Test** (`npm test`): **PASS** (exit 0, 158931ms)
```text
     [33m[2m✓[22m[39m [S1] allows managed-block writes inside repos under symlinked OS/workspace ancestor dirs while still blocking in-repo deep symlinks[33m 1920[2mms[22m[39m
     [33m[2m✓[22m[39m [S2] allows trusted-base targeted RED specialization (cargo/vitest/pytest/go) with shell:false while blocking untrusted repos and injection/config flags[33m 5352[2mms[22m[39m
     [33m[2m✓[22m[39m [S3] tolerates benign additive top-level helpers (TS/Rust) and new describe blocks after RED while strictly blocking shadowing, hooks, and wrappers[33m 10320[2mms[22m[39m
     [33m[2m✓[22m[39m [S4] recognizes Chinese quick micro-spec scenario headings (`#### 场景 [S1]:`) without false MISSING_SCENARIO warnings[33m 3207[2mms[22m[39m
     [33m[2m✓[22m[39m [S5] echoes --allow-no-red waiver in STRICT PROBE_EVIDENCE_REQUIRED Next command hint without prematurely persisting waiver[33m 12181[2mms[22m[39m
     [33m[2m✓[22m[39m [S1] [S2] [S3] [S4] [S5] locks all 17 blind-probe regressions (decoy .git, out-of-boundary root, symlinked vitest RCE, Go ./... wildcard, describe default-arg / Python globals / Go init / TS return-type helper, Chinese duplicate/traceability, and shell-safe waiver echo)[33m 6102[2mms[22m[39m
 [32m✓[39m tests/verify-and-diff.test.ts [2m([22m[2m6 tests[22m[2m)[22m[33m 20665[2mms[22m[39m
   [32m✓[39m diff preview, content-tree fingerprinting & deterministic verifier [2m(6)[22m
     [33m[2m✓[22m[39m executes verification commands, rejects zero-command runs, and enforces streaming hang detection + CPU liveness + maxTimeoutMs[33m 16063[2mms[22m[39m
     [33m[2m✓[22m[39m content-tree fingerprint survives git add, git commit, and tasks.md checkoff, yet catches Chinese filename, spec, config, and non-Git edits[33m 4270[2mms[22m[39m

[2m Test Files [22m [1m[32m106 passed[39m[22m[90m (106)[39m
[2m      Tests [22m [1m[32m540 passed[39m[22m[2m | [22m[33m5 skipped[39m[90m (545)[39m
[2m   Start at [22m 18:50:38
[2m   Duration [22m 151.51s[2m (tests 98%, import 1%)[22m
```
- **Lint** (`npm run typecheck`): **PASS** (exit 0, 4736ms)
```text
> specrule@0.13.0 typecheck
> tsc --noEmit
```
- **Build** (`npm run build`): **PASS** (exit 0, 7583ms)
```text
> specrule@0.13.0 build
> tsc -p tsconfig.json
```

<!-- Machine-parsed section: keep headings and PASS/FAIL labels in English -->
### Verification Run — 2026-12-28T10:59:22.191Z
- Spec Validation: PASS (0 issue(s))
- Workspace Fingerprint: `9a03a70e5ae37772`
- **Test** (`npm test`): **PASS** (exit 0, 128832ms)
```text
 [32m✓[39m tests/v090-finish-fingerprint-reuse.test.ts [2m([22m[2m4 tests[22m[2m)[22m[33m 14542[2mms[22m[39m
   [32m✓[39m v0.9.0 safe fresh-verification fingerprint reuse in `specrule finish` [2m(4)[22m
     [33m[2m✓[22m[39m [S1] reuses fresh passing verification in `finish` (1 test run total) while standalone `verify` always re-executes[33m 8823[2mms[22m[39m
     [33m[2m✓[22m[39m [S2] refuses reuse and re-runs tests whenever code, spec artifacts, evidence.md, commands, package.json#scripts, or --test override changes[33m 2454[2mms[22m[39m
     [33m[2m✓[22m[39m [S3] emits delta-only MODIFIED spec template when living spec exists and ADDED when absent (en & zh-CN)[33m 606[2mms[22m[39m
     [33m[2m✓[22m[39m [S4] invalidates reuse & blocks live when living-spec guardrails change, surfaces proactive [Active Guardrails] radar, and emits Rust #[test] probe hint[33m 2656[2mms[22m[39m
 [32m✓[39m tests/verify-and-diff.test.ts [2m([22m[2m6 tests[22m[2m)[22m[33m 18444[2mms[22m[39m
   [32m✓[39m diff preview, content-tree fingerprinting & deterministic verifier [2m(6)[22m
     [33m[2m✓[22m[39m executes verification commands, rejects zero-command runs, and enforces streaming hang detection + CPU liveness + maxTimeoutMs[33m 15324[2mms[22m[39m
     [33m[2m✓[22m[39m content-tree fingerprint survives git add, git commit, and tasks.md checkoff, yet catches Chinese filename, spec, config, and non-Git edits[33m 2841[2mms[22m[39m

[2m Test Files [22m [1m[32m106 passed[39m[22m[90m (106)[39m
[2m      Tests [22m [1m[32m541 passed[39m[22m[2m | [22m[33m5 skipped[39m[90m (546)[39m
[2m   Start at [22m 18:57:11
[2m   Duration [22m 123.32s[2m (tests 98%, import 1%)[22m
```
- **Lint** (`npm run typecheck`): **PASS** (exit 0, 2990ms)
```text
> specrule@0.13.0 typecheck
> tsc --noEmit
```
- **Build** (`npm run build`): **PASS** (exit 0, 4287ms)
```text
> specrule@0.13.0 build
> tsc -p tsconfig.json
```

<!-- SPECRULE:REVIEW:START -->
### Two-Stage Review Record — 2026-12-28T10:59:44.272Z
- Workspace Fingerprint: `9a03a70e5ae37772`
- Artifacts Fingerprint: `fe631368941ed8ce`
- Review Tier: `standard` (computed: `standard`, reviewer: `host`)
- Stage 1 Spec Compliance: PASS
- Stage 2 Code Quality: PASS
- Notes: Wave 8 (v118 4-model consensus + Helium R1/R2 GO): W8-01 monorepo path/MIME radar precision, W8-02 multiset+bounded-skeleton baseline shim conservation & compound-import block, W8-03 MCP specrule_new/TASKS_INCOMPLETE guidance, W8-04 RENAMED syntax error guidance. 106/106 suites green, max 694L (0 soft warnings), 0 cycles.
<!-- SPECRULE:REVIEW:END -->
