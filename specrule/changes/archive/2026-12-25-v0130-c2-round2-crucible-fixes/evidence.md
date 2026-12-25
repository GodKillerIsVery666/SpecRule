# Verification Evidence: v0130-c2-round2-crucible-fixes

<!-- Machine-parsed section: keep headings and PASS/FAIL labels in English -->
### Verification Run — 2026-12-25T07:58:55.847Z
- Spec Validation: PASS (0 issue(s))
- Workspace Fingerprint: `2263840c5b2da6e2`
- **Test** (`npm test`): **PASS** (exit 0, 133903ms)
```text
     [33m[2m✓[22m[39m [S1] allows managed-block writes inside repos under symlinked OS/workspace ancestor dirs while still blocking in-repo deep symlinks[33m 1652[2mms[22m[39m
     [33m[2m✓[22m[39m [S2] allows trusted-base targeted RED specialization (cargo/vitest/pytest/go) with shell:false while blocking untrusted repos and injection/config flags[33m 4754[2mms[22m[39m
     [33m[2m✓[22m[39m [S3] tolerates benign additive top-level helpers (TS/Rust) and new describe blocks after RED while strictly blocking shadowing, hooks, and wrappers[33m 9256[2mms[22m[39m
     [33m[2m✓[22m[39m [S4] recognizes Chinese quick micro-spec scenario headings (`#### 场景 [S1]:`) without false MISSING_SCENARIO warnings[33m 3093[2mms[22m[39m
     [33m[2m✓[22m[39m [S5] echoes --allow-no-red waiver in STRICT PROBE_EVIDENCE_REQUIRED Next command hint without prematurely persisting waiver[33m 10727[2mms[22m[39m
     [33m[2m✓[22m[39m [S1] [S2] [S3] [S4] [S5] locks all 17 blind-probe regressions (decoy .git, out-of-boundary root, symlinked vitest RCE, Go ./... wildcard, describe default-arg / Python globals / Go init / TS return-type helper, Chinese duplicate/traceability, and shell-safe waiver echo)[33m 6180[2mms[22m[39m
 [32m✓[39m tests/verify-and-diff.test.ts [2m([22m[2m6 tests[22m[2m)[22m[33m 19565[2mms[22m[39m
   [32m✓[39m diff preview, content-tree fingerprinting & deterministic verifier [2m(6)[22m
     [33m[2m✓[22m[39m executes verification commands, rejects zero-command runs, and enforces streaming hang detection + CPU liveness + maxTimeoutMs[33m 15275[2mms[22m[39m
     [33m[2m✓[22m[39m content-tree fingerprint survives git add, git commit, and tasks.md checkoff, yet catches Chinese filename, spec, config, and non-Git edits[33m 3918[2mms[22m[39m

[2m Test Files [22m [1m[32m96 passed[39m[22m[90m (96)[39m
[2m      Tests [22m [1m[32m478 passed[39m[22m[2m | [22m[33m5 skipped[39m[90m (483)[39m
[2m   Start at [22m 15:56:38
[2m   Duration [22m 127.25s[2m (tests 98%, import 1%)[22m
```
- **Lint** (`npm run typecheck`): **PASS** (exit 0, 4757ms)
```text
> specrule@0.12.4 typecheck
> tsc --noEmit
```
- **Build** (`npm run build`): **PASS** (exit 0, 5694ms)
```text
> specrule@0.12.4 build
> tsc -p tsconfig.json
```

### Adversarial Probe Receipt — 2026-12-25T08:01:41.076Z
- Code Fingerprint: `2263840c5b2da6e2` (unchanged before/after probe)
- Probe Hash: `46abd621021a24fe` | Cases: 4 | Assertions: 12 | Result: **PASS** (exit 0, 5516ms)
- Files: specrule/changes/v0130-c2-round2-crucible-fixes/.probes/__sr_probe_adversarial.test.ts
```text
[1m[30m[46m RUN [49m[39m[22m [36mv5.1.2 [39m[90mF:/ZcodeProject/SpecRule[39m

 [32m✓[39m specrule/changes/v0130-c2-round2-crucible-fixes/.probes/__sr_probe_adversarial.test.ts [2m([22m[2m4 tests[22m[2m)[22m[32m 84[2mms[22m[39m

[2m Test Files [22m [1m[32m1 passed[39m[22m[90m (1)[39m
[2m      Tests [22m [1m[32m4 passed[39m[22m[90m (4)[39m
[2m   Start at [22m 16:01:36
[2m   Duration [22m 4.31s[2m (import 61%, transform 37%, tests 2%)[22m
```

<!-- SPECRULE:REVIEW:START -->
### Two-Stage Review Record — 2026-12-25T08:02:17.553Z
- Workspace Fingerprint: `2263840c5b2da6e2`
- Artifacts Fingerprint: `b7cefa560c0458ca`
- Review Tier: `strict` (computed: `strict`, reviewer: `subagent`)
- Stage 1 Spec Compliance: PASS
- Stage 2 Code Quality: PASS
- Notes: Helium 2-round blind red-team audit GO + independent blind probe PASS (4 cases, 12 assertions, exit 0); full suite + test:heavy + lint:size (0 soft warnings) + lint:cycles (0 cycles) all green. | Round-2 crucible fixes verified: guardrail-scope radar, MCP Gate B diagnostics + top-level next, Windows print-config claude paths, and top-level ## Invariants bullet extraction.
<!-- SPECRULE:REVIEW:END -->
