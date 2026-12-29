# Verification Evidence: fix-linux-multicall-exe-symlink

<!-- Machine-parsed section: keep headings and PASS/FAIL labels in English -->
### Verification Run — 2026-12-29T09:16:02.882Z
- Spec Validation: PASS (0 issue(s))
- Workspace Fingerprint: `84558185c78145e1`
- **Test** (`npm test`): **PASS** (exit 0, 153630ms)
```text
 [32m✓[39m tests/v090-finish-fingerprint-reuse.test.ts [2m([22m[2m4 tests[22m[2m)[22m[33m 18150[2mms[22m[39m
   [32m✓[39m v0.9.0 safe fresh-verification fingerprint reuse in `specrule finish` [2m(4)[22m
     [33m[2m✓[22m[39m [S1] reuses fresh passing verification in `finish` (1 test run total) while standalone `verify` always re-executes[33m 10424[2mms[22m[39m
     [33m[2m✓[22m[39m [S2] refuses reuse and re-runs tests whenever code, spec artifacts, evidence.md, commands, package.json#scripts, or --test override changes[33m 3315[2mms[22m[39m
     [33m[2m✓[22m[39m [S3] emits delta-only MODIFIED spec template when living spec exists and ADDED when absent (en & zh-CN)[33m 818[2mms[22m[39m
     [33m[2m✓[22m[39m [S4] invalidates reuse & blocks live when living-spec guardrails change, surfaces proactive [Active Guardrails] radar, and emits Rust #[test] probe hint[33m 3590[2mms[22m[39m
 [32m✓[39m tests/verify-and-diff.test.ts [2m([22m[2m6 tests[22m[2m)[22m[33m 21145[2mms[22m[39m
   [32m✓[39m diff preview, content-tree fingerprinting & deterministic verifier [2m(6)[22m
     [33m[2m✓[22m[39m executes verification commands, rejects zero-command runs, and enforces streaming hang detection + CPU liveness + maxTimeoutMs[33m 15883[2mms[22m[39m
     [33m[2m✓[22m[39m content-tree fingerprint survives git add, git commit, and tasks.md checkoff, yet catches Chinese filename, spec, config, and non-Git edits[33m 4940[2mms[22m[39m

[2m Test Files [22m [1m[32m108 passed[39m[22m[90m (108)[39m
[2m      Tests [22m [1m[32m546 passed[39m[22m[2m | [22m[33m5 skipped[39m[90m (551)[39m
[2m   Start at [22m 17:13:24
[2m   Duration [22m 145.97s[2m (tests 98%, import 1%)[22m
```
- **Lint** (`npm run typecheck`): **PASS** (exit 0, 5692ms)
```text
> specrule@0.13.1 typecheck
> tsc --noEmit
```
- **Build** (`npm run build`): **PASS** (exit 0, 6401ms)
```text
> specrule@0.13.1 build
> tsc -p tsconfig.json
```

<!-- SPECRULE:REVIEW:START -->
### Two-Stage Review Record — 2026-12-29T09:16:05.721Z
- Workspace Fingerprint: `84558185c78145e1`
- Artifacts Fingerprint: `f8ac1c48c06d0ad6`
- Review Tier: `light` (computed: `light`, reviewer: `host`, DEGRADED: single-context)
- Stage 1 Spec Compliance: SKIPPED
- Stage 2 Code Quality: PASS
- Notes: Preserve external symlink argv[0] in resolveSystemExecutableOutsideRepo for Linux/macOS multi-call binaries (cargo->rustup, python venv) while enforcing candidateReal outside-repo containment.
<!-- SPECRULE:REVIEW:END -->
