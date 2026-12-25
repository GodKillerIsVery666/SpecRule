# Verification Evidence: v0125-crucible-hardening

<!-- Machine-parsed section: keep headings and PASS/FAIL labels in English -->
### Verification Run — 2026-12-25T01:12:38.000Z
- Spec Validation: PASS (0 issue(s))
- Workspace Fingerprint: `aaef013cb26211c4`
- **Test** (`npm test`): **PASS** (exit 0, 114980ms)
```text
     [33m[2m✓[22m[39m [S1] allows managed-block writes inside repos under symlinked OS/workspace ancestor dirs while still blocking in-repo deep symlinks[33m 1433[2mms[22m[39m
     [33m[2m✓[22m[39m [S2] allows trusted-base targeted RED specialization (cargo/vitest/pytest/go) with shell:false while blocking untrusted repos and injection/config flags[33m 4523[2mms[22m[39m
     [33m[2m✓[22m[39m [S3] tolerates benign additive top-level helpers (TS/Rust) and new describe blocks after RED while strictly blocking shadowing, hooks, and wrappers[33m 8395[2mms[22m[39m
     [33m[2m✓[22m[39m [S4] recognizes Chinese quick micro-spec scenario headings (`#### 场景 [S1]:`) without false MISSING_SCENARIO warnings[33m 2486[2mms[22m[39m
     [33m[2m✓[22m[39m [S5] echoes --allow-no-red waiver in STRICT PROBE_EVIDENCE_REQUIRED Next command hint without prematurely persisting waiver[33m 10276[2mms[22m[39m
     [33m[2m✓[22m[39m [S1] [S2] [S3] [S4] [S5] locks all 17 blind-probe regressions (decoy .git, out-of-boundary root, symlinked vitest RCE, Go ./... wildcard, describe default-arg / Python globals / Go init / TS return-type helper, Chinese duplicate/traceability, and shell-safe waiver echo)[33m 5419[2mms[22m[39m
 [32m✓[39m tests/verify-and-diff.test.ts [2m([22m[2m6 tests[22m[2m)[22m[33m 18111[2mms[22m[39m
   [32m✓[39m diff preview, content-tree fingerprinting & deterministic verifier [2m(6)[22m
     [33m[2m✓[22m[39m executes verification commands, rejects zero-command runs, and enforces streaming hang detection + CPU liveness + maxTimeoutMs[33m 14761[2mms[22m[39m
     [33m[2m✓[22m[39m content-tree fingerprint survives git add, git commit, and tasks.md checkoff, yet catches Chinese filename, spec, config, and non-Git edits[33m 3106[2mms[22m[39m

[2m Test Files [22m [1m[32m91 passed[39m[22m[90m (91)[39m
[2m      Tests [22m [1m[32m444 passed[39m[22m[2m | [22m[33m5 skipped[39m[90m (449)[39m
[2m   Start at [22m 09:10:40
[2m   Duration [22m 109.74s[2m (tests 98%, import 1%)[22m
```
- **Lint** (`npm run typecheck`): **PASS** (exit 0, 3095ms)
```text
> specrule@0.12.4 typecheck
> tsc --noEmit
```
- **Build** (`npm run build`): **PASS** (exit 0, 4291ms)
```text
> specrule@0.12.4 build
> tsc -p tsconfig.json
```

### Adversarial Probe Receipt — 2026-12-25T01:15:21.055Z
- Code Fingerprint: `aaef013cb26211c4` (unchanged before/after probe)
- Probe Hash: `ee66b7f271c35718` | Cases: 4 | Assertions: 12 | Result: **FAIL** (exit 1, 2440ms)
- Files: specrule/changes/v0125-crucible-hardening/.probes/__sr_probe_v0125_blind_audit.test.ts
```text
[36m [2m❯[22m specrule/changes/v0125-crucible-hardening/.probes/__sr_probe_v0125_blind_audit.test.ts:[2m43:8[22m[39m
    [90m 41|[39m       hasRetire[33m:[39m second[33m.[39mmergedMarkdown[33m.[39m[34mincludes[39m([32m'retire-me'[39m)[33m,[39m
    [90m 42|[39m       keptFence[33m:[39m second[33m.[39mmergedMarkdown[33m.[39m[34mincludes[39m([32m'keep_in_fence'[39m)
    [90m 43|[39m     }).toEqual({ errors: 0, evalCount: 1, hasFake: false, hasMigrate: …
    [90m   |[39m        [31m^[39m
    [90m 44|[39m     const badRes = mergeDeltaSpec(base, '## ADDED Requirements\n### Re…
    [90m 45|[39m     expect(badRes.errors.length > 0 && /ReDoS/i.test(badRes.errors.joi…

[31m[2m⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯[1/1]⎯[22m[39m


[2m Test Files [22m [1m[31m1 failed[39m[22m[90m (1)[39m
[2m      Tests [22m [1m[31m1 failed[39m[22m[2m | [22m[1m[32m3 passed[39m[22m[90m (4)[39m
[2m   Start at [22m 09:15:19
[2m   Duration [22m 1.47s[2m (import 63%, transform 30%, tests 7%)[22m
```

<!-- Machine-parsed section: keep headings and PASS/FAIL labels in English -->
### Verification Run — 2026-12-25T01:20:00.132Z
- Spec Validation: PASS (0 issue(s))
- Workspace Fingerprint: `f078e9451def08c7`
- **Test** (`npm test`): **PASS** (exit 0, 120850ms)
```text
     [33m[2m✓[22m[39m [S1] allows managed-block writes inside repos under symlinked OS/workspace ancestor dirs while still blocking in-repo deep symlinks[33m 1404[2mms[22m[39m
     [33m[2m✓[22m[39m [S2] allows trusted-base targeted RED specialization (cargo/vitest/pytest/go) with shell:false while blocking untrusted repos and injection/config flags[33m 4619[2mms[22m[39m
     [33m[2m✓[22m[39m [S3] tolerates benign additive top-level helpers (TS/Rust) and new describe blocks after RED while strictly blocking shadowing, hooks, and wrappers[33m 8783[2mms[22m[39m
     [33m[2m✓[22m[39m [S4] recognizes Chinese quick micro-spec scenario headings (`#### 场景 [S1]:`) without false MISSING_SCENARIO warnings[33m 2886[2mms[22m[39m
     [33m[2m✓[22m[39m [S5] echoes --allow-no-red waiver in STRICT PROBE_EVIDENCE_REQUIRED Next command hint without prematurely persisting waiver[33m 11164[2mms[22m[39m
     [33m[2m✓[22m[39m [S1] [S2] [S3] [S4] [S5] locks all 17 blind-probe regressions (decoy .git, out-of-boundary root, symlinked vitest RCE, Go ./... wildcard, describe default-arg / Python globals / Go init / TS return-type helper, Chinese duplicate/traceability, and shell-safe waiver echo)[33m 6064[2mms[22m[39m
 [32m✓[39m tests/verify-and-diff.test.ts [2m([22m[2m6 tests[22m[2m)[22m[33m 19064[2mms[22m[39m
   [32m✓[39m diff preview, content-tree fingerprinting & deterministic verifier [2m(6)[22m
     [33m[2m✓[22m[39m executes verification commands, rejects zero-command runs, and enforces streaming hang detection + CPU liveness + maxTimeoutMs[33m 15001[2mms[22m[39m
     [33m[2m✓[22m[39m content-tree fingerprint survives git add, git commit, and tasks.md checkoff, yet catches Chinese filename, spec, config, and non-Git edits[33m 3778[2mms[22m[39m

[2m Test Files [22m [1m[32m91 passed[39m[22m[90m (91)[39m
[2m      Tests [22m [1m[32m444 passed[39m[22m[2m | [22m[33m5 skipped[39m[90m (449)[39m
[2m   Start at [22m 09:17:55
[2m   Duration [22m 115.78s[2m (tests 98%, import 1%)[22m
```
- **Lint** (`npm run typecheck`): **PASS** (exit 0, 3856ms)
```text
> specrule@0.12.4 typecheck
> tsc --noEmit
```
- **Build** (`npm run build`): **PASS** (exit 0, 4972ms)
```text
> specrule@0.12.4 build
> tsc -p tsconfig.json
```

### Adversarial Probe Receipt — 2026-12-25T01:20:35.341Z
- Code Fingerprint: `f078e9451def08c7` (unchanged before/after probe)
- Probe Hash: `ff9269169322d3f3` | Cases: 4 | Assertions: 12 | Result: **PASS** (exit 0, 1615ms)
- Files: specrule/changes/v0125-crucible-hardening/.probes/__sr_probe_v0125_blind_audit.test.ts
```text
[1m[30m[46m RUN [49m[39m[22m [36mv5.1.2 [39m[90mF:/ZcodeProject/SpecRule[39m

 [32m✓[39m specrule/changes/v0125-crucible-hardening/.probes/__sr_probe_v0125_blind_audit.test.ts [2m([22m[2m4 tests[22m[2m)[22m[32m 105[2mms[22m[39m

[2m Test Files [22m [1m[32m1 passed[39m[22m[90m (1)[39m
[2m      Tests [22m [1m[32m4 passed[39m[22m[90m (4)[39m
[2m   Start at [22m 09:20:34
[2m   Duration [22m 615ms[2m (import 39%, transform 36%, tests 24%, worker 1%)[22m
```

<!-- SPECRULE:REVIEW:START -->
### Two-Stage Review Record — 2026-12-25T01:23:12.299Z
- Workspace Fingerprint: `f078e9451def08c7`
- Artifacts Fingerprint: `82d26e8e61572835`
- Review Tier: `standard` (computed: `standard`, reviewer: `host`)
- Stage 1 Spec Compliance: PASS
- Stage 2 Code Quality: PASS
- Notes: SECOND_PASS: skipped (0 findings); verified 16 prod file(s), 8 scenario(s) mapped, 9 test(s) added.
<!-- SPECRULE:REVIEW:END -->
