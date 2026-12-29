# Verification Evidence: v0131-w9-python-monorepo-hardening

<!-- Machine-parsed section: keep headings and PASS/FAIL labels in English -->
### Verification Run — 2026-12-29T08:48:32.003Z
- Spec Validation: PASS (0 issue(s))
- Workspace Fingerprint: `7e8c9fd4f238358d`
- **Test** (`npm test`): **FAIL** (exit 1, 161962ms)
```text
     [33m[2m✓[22m[39m [S1] reuses fresh passing verification in `finish` (1 test run total) while standalone `verify` always re-executes[33m 10555[2mms[22m[39m
     [33m[2m✓[22m[39m [S2] refuses reuse and re-runs tests whenever code, spec artifacts, evidence.md, commands, package.json#scripts, or --test override changes[33m 2796[2mms[22m[39m
     [33m[2m✓[22m[39m [S3] emits delta-only MODIFIED spec template when living spec exists and ADDED when absent (en & zh-CN)[33m 838[2mms[22m[39m
     [33m[2m✓[22m[39m [S4] invalidates reuse & blocks live when living-spec guardrails change, surfaces proactive [Active Guardrails] radar, and emits Rust #[test] probe hint[33m 3550[2mms[22m[39m
 [32m✓[39m tests/v069-live-friction-and-macos.test.ts [2m([22m[2m6 tests[22m[2m)[22m[33m 42103[2mms[22m[39m
   [32m✓[39m v0.6.9 Live 4-Model Friction Fixes & macOS CI Symlink Root Fix [2m(6)[22m
     [33m[2m✓[22m[39m [S1] allows managed-block writes inside repos under symlinked OS/workspace ancestor dirs while still blocking in-repo deep symlinks[33m 1804[2mms[22m[39m
     [33m[2m✓[22m[39m [S2] allows trusted-base targeted RED specialization (cargo/vitest/pytest/go) with shell:false while blocking untrusted repos and injection/config flags[33m 6687[2mms[22m[39m
     [33m[2m✓[22m[39m [S3] tolerates benign additive top-level helpers (TS/Rust) and new describe blocks after RED while strictly blocking shadowing, hooks, and wrappers[33m 11424[2mms[22m[39m
     [33m[2m✓[22m[39m [S4] recognizes Chinese quick micro-spec scenario headings (`#### 场景 [S1]:`) without false MISSING_SCENARIO warnings[33m 3640[2mms[22m[39m
     [33m[2m✓[22m[39m [S5] echoes --allow-no-red waiver in STRICT PROBE_EVIDENCE_REQUIRED Next command hint without prematurely persisting waiver[33m 11992[2mms[22m[39m
     [33m[2m✓[22m[39m [S1] [S2] [S3] [S4] [S5] locks all 17 blind-probe regressions (decoy .git, out-of-boundary root, symlinked vitest RCE, Go ./... wildcard, describe default-arg / Python globals / Go init / TS return-type helper, Chinese duplicate/traceability, and shell-safe waiver echo)[33m 6552[2mms[22m[39m
 [32m✓[39m tests/verify-and-diff.test.ts [2m([22m[2m6 tests[22m[2m)[22m[33m 20874[2mms[22m[39m
   [32m✓[39m diff preview, content-tree fingerprinting & deterministic verifier [2m(6)[22m
     [33m[2m✓[22m[39m executes verification commands, rejects zero-command runs, and enforces streaming hang detection + CPU liveness + maxTimeoutMs[33m 16141[2mms[22m[39m
     [33m[2m✓[22m[39m content-tree fingerprint survives git add, git commit, and tasks.md checkoff, yet catches Chinese filename, spec, config, and non-Git edits[33m 4417[2mms[22m[39m

[31m⎯⎯⎯⎯⎯⎯⎯[39m[1m[41m Failed Tests 1 [49m[22m[31m⎯⎯⎯⎯⎯⎯⎯[39m

[41m[1m FAIL [22m[49m tests/v090-strong-governance-blind-audit.test.ts[2m > [22mv0.9.0 strong-governance blind adversarial audit regressions (12 findings locked)[2m > [22m[S2] selects language-matched src/ import hints even when JSON configs or mixed-language files sort first
[31m[1mAssertionError[22m: expected '1) Dispatch 1 blind subagent on specr…' to contain 'from src.b import'[39m

Expected: [32m"from src.b import"[39m
Received: [31m"1) Dispatch 1 blind subagent on specrule/changes/demo/.review-brief.md to write 1 probe (file: `specrule/changes/demo/.probes/__sr_probe_adversarial.py`; target production Python file(s): src/b.PY (unittest.TestCase); tag every test title with [S1], [S2] (or [Invariant]); 2-4 cases, 2-12 assertions, <=150 code lines, NEVER import tests/) & run `specrule probe demo`  2) If PASS -> re-run `specrule finish demo`; if FAIL -> fix prod bug & re-run probe + `specrule finish demo` (or adjudicate spec-gap via `specrule review demo --stage1 pass --stage2 pass --tier strict --reviewer subagent --adjudicate-probe spec-gap --probe-note "UNSPECIFIED: ..."`)."[39m

[36m [2m❯[22m tests/v090-strong-governance-blind-audit.test.ts:[2m115:24[22m[39m
    [90m113|[39m     })[33m;[39m
    [90m114|[39m     expect(g2.probeRelPath).toBe('specrule/changes/demo/.probes/__sr_p…
    [90m115|[39m     [34mexpect[39m(g2[33m.[39mnextCmd)[33m.[39m[34mtoContain[39m([32m'from src.b import'[39m)[33m;[39m
    [90m   |[39m                        [31m^[39m
    [90m116|[39m
    [90m117|[39m     [35mconst[39m g3 [33m=[39m [34mbuildStrictProbeActionGuidance[39m({

[31m[2m⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯[1/1]⎯[22m[39m


[2m Test Files [22m [1m[31m1 failed[39m[22m[2m | [22m[1m[32m106 passed[39m[22m[90m (107)[39m
[2m      Tests [22m [1m[31m1 failed[39m[22m[2m | [22m[1m[32m543 passed[39m[22m[2m | [22m[33m5 skipped[39m[90m (549)[39m
[2m   Start at [22m 16:45:45
[2m   Duration [22m 153.76s[2m (tests 98%, import 1%, transform 1%)[22m
```
- **Lint** (`npm run typecheck`): **PASS** (exit 0, 5418ms)
```text
> specrule@0.13.0 typecheck
> tsc --noEmit
```
- **Build** (`npm run build`): **PASS** (exit 0, 6899ms)
```text
> specrule@0.13.0 build
> tsc -p tsconfig.json
```

<!-- Machine-parsed section: keep headings and PASS/FAIL labels in English -->
### Verification Run — 2026-12-29T08:55:07.731Z
- Spec Validation: PASS (0 issue(s))
- Workspace Fingerprint: `256a2116897a50a3`
- **Test** (`npm test`): **PASS** (exit 0, 143551ms)
```text
     [33m[2m✓[22m[39m [S1] allows managed-block writes inside repos under symlinked OS/workspace ancestor dirs while still blocking in-repo deep symlinks[33m 1916[2mms[22m[39m
     [33m[2m✓[22m[39m [S2] allows trusted-base targeted RED specialization (cargo/vitest/pytest/go) with shell:false while blocking untrusted repos and injection/config flags[33m 4883[2mms[22m[39m
     [33m[2m✓[22m[39m [S3] tolerates benign additive top-level helpers (TS/Rust) and new describe blocks after RED while strictly blocking shadowing, hooks, and wrappers[33m 9323[2mms[22m[39m
     [33m[2m✓[22m[39m [S4] recognizes Chinese quick micro-spec scenario headings (`#### 场景 [S1]:`) without false MISSING_SCENARIO warnings[33m 3102[2mms[22m[39m
     [33m[2m✓[22m[39m [S5] echoes --allow-no-red waiver in STRICT PROBE_EVIDENCE_REQUIRED Next command hint without prematurely persisting waiver[33m 11129[2mms[22m[39m
     [33m[2m✓[22m[39m [S1] [S2] [S3] [S4] [S5] locks all 17 blind-probe regressions (decoy .git, out-of-boundary root, symlinked vitest RCE, Go ./... wildcard, describe default-arg / Python globals / Go init / TS return-type helper, Chinese duplicate/traceability, and shell-safe waiver echo)[33m 6330[2mms[22m[39m
 [32m✓[39m tests/verify-and-diff.test.ts [2m([22m[2m6 tests[22m[2m)[22m[33m 20505[2mms[22m[39m
   [32m✓[39m diff preview, content-tree fingerprinting & deterministic verifier [2m(6)[22m
     [33m[2m✓[22m[39m executes verification commands, rejects zero-command runs, and enforces streaming hang detection + CPU liveness + maxTimeoutMs[33m 15818[2mms[22m[39m
     [33m[2m✓[22m[39m content-tree fingerprint survives git add, git commit, and tasks.md checkoff, yet catches Chinese filename, spec, config, and non-Git edits[33m 4323[2mms[22m[39m

[2m Test Files [22m [1m[32m107 passed[39m[22m[90m (107)[39m
[2m      Tests [22m [1m[32m545 passed[39m[22m[2m | [22m[33m5 skipped[39m[90m (550)[39m
[2m   Start at [22m 16:52:39
[2m   Duration [22m 135.91s[2m (tests 98%, import 2%)[22m
```
- **Lint** (`npm run typecheck`): **PASS** (exit 0, 5471ms)
```text
> specrule@0.13.0 typecheck
> tsc --noEmit
```
- **Build** (`npm run build`): **PASS** (exit 0, 6747ms)
```text
> specrule@0.13.0 build
> tsc -p tsconfig.json
```

<!-- SPECRULE:REVIEW:START -->
### Two-Stage Review Record — 2026-12-29T08:55:30.736Z
- Workspace Fingerprint: `256a2116897a50a3`
- Artifacts Fingerprint: `b5bddd5e4b4ab5d4`
- Review Tier: `standard` (computed: `standard`, reviewer: `host`)
- Stage 1 Spec Compliance: PASS
- Stage 2 Code Quality: PASS
- Notes: Wave 9 (v120 4-model consensus + Helium R1/R2 GO closing 4H+5M+2L): W9-01 Python monorepo/src probe import spec + safe PYTHONPATH & PYTHONSAFEPATH=1, W9-02 pure-literal lexical Python additive decorator RED conservation & dangerous Python import block, W9-03 monotonic safe unittest discover -s/-t/-p specialization & test discovery alignment. 107/107 suites green, 190 files max 694L (0 soft warnings), 0 cycles.
<!-- SPECRULE:REVIEW:END -->
