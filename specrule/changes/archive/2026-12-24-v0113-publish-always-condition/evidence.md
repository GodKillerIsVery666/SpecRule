# Verification Evidence: v0113-publish-always-condition

<!-- Machine-parsed section: keep headings and PASS/FAIL labels in English -->
### Verification Run — 2026-12-24T00:41:04.246Z
- Spec Validation: PASS (0 issue(s))
- Workspace Fingerprint: `732c9a5b4c0c31cd`
- **Test** (`npm test`): **PASS** (exit 0, 201386ms)
```text
     [33m[2m✓[22m[39m [S4] invalidates reuse & blocks live when living-spec guardrails change, surfaces proactive [Active Guardrails] radar, and emits Rust #[test] probe hint[33m 3934[2mms[22m[39m
 [32m✓[39m tests/verify-and-diff.test.ts [2m([22m[2m6 tests[22m[2m)[22m[33m 24024[2mms[22m[39m
   [32m✓[39m diff preview, content-tree fingerprinting & deterministic verifier [2m(6)[22m
     [33m[2m✓[22m[39m previews Delta Spec merge diffs against existing living specs without mutating files[33m 464[2mms[22m[39m
     [33m[2m✓[22m[39m executes verification commands, rejects zero-command runs, and enforces streaming hang detection + CPU liveness + maxTimeoutMs[33m 18374[2mms[22m[39m
     [33m[2m✓[22m[39m content-tree fingerprint survives git add, git commit, and tasks.md checkoff, yet catches Chinese filename, spec, config, and non-Git edits[33m 5102[2mms[22m[39m
 [32m✓[39m tests/v0105-legacy-syntax-longevity.test.ts [2m([22m[2m4 tests[22m[2m)[22m[33m 111133[2mms[22m[39m
   [32m✓[39m v0.10.5 legacy syntax hardening, Week-3 longevity guards & multi-module manual-cmd advisor [2m(4)[22m
     [33m[2m✓[22m[39m [S3] passes 30-consecutive-archive Week-3 longevity stress test with bounded context injection, deduplicated invariants, preserved contractTests, and read-only doctor bloat warning[33m 107537[2mms[22m[39m
     [33m[2m✓[22m[39m [S4] generates read-only copy-paste multi-module manual-cmd YAML snippets (Maven, Gradle, C#, C++) without touching config.yaml or false-triggering single-module repos[33m 3563[2mms[22m[39m

[2m Test Files [22m [1m[32m81 passed[39m[22m[90m (81)[39m
[2m      Tests [22m [1m[32m390 passed[39m[22m[2m | [22m[33m5 skipped[39m[90m (395)[39m
[2m   Start at [22m 08:37:37
[2m   Duration [22m 193.99s[2m (tests 99%, import 1%)[22m
```
- **Lint** (`npm run typecheck`): **PASS** (exit 0, 5318ms)
```text
> specrule@0.11.3 typecheck
> tsc --noEmit
```
- **Build** (`npm run build`): **PASS** (exit 0, 7053ms)
```text
> specrule@0.11.3 build
> tsc -p tsconfig.json
```

<!-- SPECRULE:REVIEW:START -->
### Two-Stage Review Record — 2026-12-24T00:41:30.507Z
- Workspace Fingerprint: `732c9a5b4c0c31cd`
- Artifacts Fingerprint: `d306b38fd35ebf83`
- Review Tier: `standard` (computed: `standard`, reviewer: `host`)
- Stage 1 Spec Compliance: PASS
- Stage 2 Code Quality: PASS
- Notes: 四模型圆桌v87全票4/4 GO，真实API载荷核实Release #54 created_at/completed_at相距900000ms，81/81测试套件全绿。
<!-- SPECRULE:REVIEW:END -->
