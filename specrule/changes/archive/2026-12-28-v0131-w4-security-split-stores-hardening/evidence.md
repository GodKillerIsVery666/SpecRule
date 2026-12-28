# Verification Evidence: v0131-w4-security-split-stores-hardening

<!-- Machine-parsed section: keep headings and PASS/FAIL labels in English -->
### Verification Run — 2026-12-28T04:11:32.288Z
- Spec Validation: PASS (0 issue(s))
- Workspace Fingerprint: `16361d8d5332dab4`
- **Test** (`npm test`): **FAIL** (exit 1, 128422ms)
```text
[31m[1mAssertionError[22m: expected '# Specification: umbrella\n\n<!-- spe…' not to match /^\s*\/eval\\\(/eval\\\([39m

[32m- Expected:[39m
/^\s*\/eval\\\(/m

[31m+ Received:[39m
"# Specification: umbrella

<!-- specrule-forbid:
  /eval\\(/ | Never eval
...
### Requirement: Keep
A
#### Scenario [S1]: a
- **WHEN** a
- **THEN** b

### Invariant: inv
"

[36m [2m❯[22m tests/probe-v0120-lossless-spec-split-and-eval-v0120_blind_audit.test.ts:[2m107:25[22m[39m
    [90m105|[39m     const nextUmb = fs.readFileSync(path.join(dir, 'specrule', 'specs'…
    [90m106|[39m     [34mexpect[39m((nextUmb[33m.[39m[34mmatch[39m([36m/-->/g[39m) [33m??[39m [])[33m.[39mlength)[33m.[39m[34mtoBe[39m([34m1[39m)[33m;[39m
    [90m107|[39m     [34mexpect[39m(nextUmb)[33m.[39mnot[33m.[39m[34mtoMatch[39m([36m/^\s*\/eval\\\(/m[39m)[33m;[39m
    [90m   |[39m                         [31m^[39m
    [90m108|[39m   })[33m;[39m
    [90m109|[39m

[31m[2m⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯[1/2]⎯[22m[39m

[41m[1m FAIL [22m[49m tests/v064-hardening.test.ts[2m > [22mv0.6.4 Cross-Process Trust Locking, Audited Contract Migration, Scoped Attribution & Guardrails (H1-H5)[2m > [22m[H4] enforces deterministic specrule-forbid guardrails on added prod diff blocks, ignores comments/tests, and fails closed on ReDoS/invalid/tampered rules
[31m[1mAssertionError[22m: expected 'FORBID_RULE_TAMPER' to be 'FORBID_INVALID_RULE' // Object.is equality[39m

Expected: [32m"FORBID_[7mINVALID_RULE[27m"[39m
Received: [31m"FORBID_[7mRULE_TAMPER[27m"[39m

[36m [2m❯[22m tests/v064-hardening.test.ts:[2m509:42[22m[39m
    [90m507|[39m     [35mconst[39m redosRes [33m=[39m [34mcheckForbidGuardrails[39m[33m![39m(repoRoot[33m,[39m [[32m'src/auth.ts'[39m])[33m;[39m
    [90m508|[39m     [34mexpect[39m(redosRes[33m.[39mok)[33m.[39m[34mtoBe[39m([35mfalse[39m)[33m;[39m
    [90m509|[39m     [34mexpect[39m(redosRes[33m.[39mviolations[[34m0[39m][33m?.[39mcode)[33m.[39m[34mtoBe[39m([32m'FORBID_INVALID_RULE'[39m)[33m;[39m
    [90m   |[39m                                          [31m^[39m
    [90m510|[39m   })[33m;[39m
    [90m511|[39m

[31m[2m⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯[2/2]⎯[22m[39m


[2m Test Files [22m [1m[31m2 failed[39m[22m[2m | [22m[1m[32m99 passed[39m[22m[90m (101)[39m
[2m      Tests [22m [1m[31m2 failed[39m[22m[2m | [22m[1m[32m502 passed[39m[22m[2m | [22m[33m5 skipped[39m[90m (509)[39m
[2m   Start at [22m 12:09:20
[2m   Duration [22m 123.96s[2m (tests 98%, import 1%)[22m
```
- **Lint** (`npm run typecheck`): **PASS** (exit 0, 3623ms)
```text
> specrule@0.13.0 typecheck
> tsc --noEmit
```
- **Build** (`npm run build`): **PASS** (exit 0, 4613ms)
```text
> specrule@0.13.0 build
> tsc -p tsconfig.json
```

<!-- Machine-parsed section: keep headings and PASS/FAIL labels in English -->
### Verification Run — 2026-12-28T04:14:56.282Z
- Spec Validation: PASS (0 issue(s))
- Workspace Fingerprint: `00a022085320c750`
- **Test** (`npm test`): **PASS** (exit 0, 118557ms)
```text
 [32m✓[39m tests/v090-finish-fingerprint-reuse.test.ts [2m([22m[2m4 tests[22m[2m)[22m[33m 13722[2mms[22m[39m
   [32m✓[39m v0.9.0 safe fresh-verification fingerprint reuse in `specrule finish` [2m(4)[22m
     [33m[2m✓[22m[39m [S1] reuses fresh passing verification in `finish` (1 test run total) while standalone `verify` always re-executes[33m 8148[2mms[22m[39m
     [33m[2m✓[22m[39m [S2] refuses reuse and re-runs tests whenever code, spec artifacts, evidence.md, commands, package.json#scripts, or --test override changes[33m 2218[2mms[22m[39m
     [33m[2m✓[22m[39m [S3] emits delta-only MODIFIED spec template when living spec exists and ADDED when absent (en & zh-CN)[33m 644[2mms[22m[39m
     [33m[2m✓[22m[39m [S4] invalidates reuse & blocks live when living-spec guardrails change, surfaces proactive [Active Guardrails] radar, and emits Rust #[test] probe hint[33m 2709[2mms[22m[39m
 [32m✓[39m tests/verify-and-diff.test.ts [2m([22m[2m6 tests[22m[2m)[22m[33m 17969[2mms[22m[39m
   [32m✓[39m diff preview, content-tree fingerprinting & deterministic verifier [2m(6)[22m
     [33m[2m✓[22m[39m executes verification commands, rejects zero-command runs, and enforces streaming hang detection + CPU liveness + maxTimeoutMs[33m 15208[2mms[22m[39m
     [33m[2m✓[22m[39m content-tree fingerprint survives git add, git commit, and tasks.md checkoff, yet catches Chinese filename, spec, config, and non-Git edits[33m 2507[2mms[22m[39m

[2m Test Files [22m [1m[32m101 passed[39m[22m[90m (101)[39m
[2m      Tests [22m [1m[32m504 passed[39m[22m[2m | [22m[33m5 skipped[39m[90m (509)[39m
[2m   Start at [22m 12:12:55
[2m   Duration [22m 113.52s[2m (tests 98%, import 1%)[22m
```
- **Lint** (`npm run typecheck`): **PASS** (exit 0, 2856ms)
```text
> specrule@0.13.0 typecheck
> tsc --noEmit
```
- **Build** (`npm run build`): **PASS** (exit 0, 4189ms)
```text
> specrule@0.13.0 build
> tsc -p tsconfig.json
```

### Adversarial Probe Receipt — 2026-12-28T04:23:55.372Z
- Code Fingerprint: `00a022085320c750` (unchanged before/after probe)
- Probe Hash: `849bbc89c459eb77` | Cases: 4 | Assertions: 11 | Result: **FAIL** (exit 1, 1630ms)
- Files: specrule/changes/v0131-w4-security-split-stores-hardening/.probes/__sr_probe_adversarial.test.ts
```text
[36m [2m❯[22m specrule/changes/v0131-w4-security-split-stores-hardening/.probes/__sr_probe_adversarial.test.ts:[2m37:69[22m[39m
    [90m 35|[39m     expect(findFirstBoundedWindowMatch(/^TOKEN/m, midLineStart)).toBe(…
    [90m 36|[39m     [34mexpect[39m([34mfindFirstBoundedWindowMatch[39m([36m/TOKEN$/m[39m[33m,[39m endSplit))[33m.[39m[34mtoBe[39m([33m-[39m[34m1[39m)[33m;[39m
    [90m 37|[39m     expect(findFirstBoundedWindowMatch(/foo\b/, wordBoundarySplit)).to…
    [90m   |[39m                                                                     [31m^[39m
    [90m 38|[39m   })[33m;[39m
    [90m 39|[39m

[31m[2m⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯[1/1]⎯[22m[39m


[2m Test Files [22m [1m[31m1 failed[39m[22m[90m (1)[39m
[2m      Tests [22m [1m[31m1 failed[39m[22m[2m | [22m[1m[32m3 passed[39m[22m[90m (4)[39m
[2m   Start at [22m 12:23:54
[2m   Duration [22m 820ms[2m (import 62%, transform 31%, tests 7%, worker 1%)[22m
```

### Adversarial Probe Receipt — 2026-12-28T04:24:45.979Z
- Code Fingerprint: `6cadbe87160e6d44` (unchanged before/after probe)
- Probe Hash: `849bbc89c459eb77` | Cases: 4 | Assertions: 11 | Result: **PASS** (exit 0, 1181ms)
- Files: specrule/changes/v0131-w4-security-split-stores-hardening/.probes/__sr_probe_adversarial.test.ts
```text
[1m[30m[46m RUN [49m[39m[22m [36mv5.1.2 [39m[90mF:/ZcodeProject/SpecRule[39m

 [32m✓[39m specrule/changes/v0131-w4-security-split-stores-hardening/.probes/__sr_probe_adversarial.test.ts [2m([22m[2m4 tests[22m[2m)[22m[32m 44[2mms[22m[39m

[2m Test Files [22m [1m[32m1 passed[39m[22m[90m (1)[39m
[2m      Tests [22m [1m[32m4 passed[39m[22m[90m (4)[39m
[2m   Start at [22m 12:24:45
[2m   Duration [22m 323ms[2m (import 42%, transform 35%, tests 22%, worker 2%)[22m
```

<!-- Machine-parsed section: keep headings and PASS/FAIL labels in English -->
### Verification Run — 2026-12-28T04:26:59.962Z
- Spec Validation: PASS (0 issue(s))
- Workspace Fingerprint: `6cadbe87160e6d44`
- **Test** (`npm test`): **PASS** (exit 0, 124871ms)
```text
 [32m✓[39m tests/v090-finish-fingerprint-reuse.test.ts [2m([22m[2m4 tests[22m[2m)[22m[33m 14550[2mms[22m[39m
   [32m✓[39m v0.9.0 safe fresh-verification fingerprint reuse in `specrule finish` [2m(4)[22m
     [33m[2m✓[22m[39m [S1] reuses fresh passing verification in `finish` (1 test run total) while standalone `verify` always re-executes[33m 8711[2mms[22m[39m
     [33m[2m✓[22m[39m [S2] refuses reuse and re-runs tests whenever code, spec artifacts, evidence.md, commands, package.json#scripts, or --test override changes[33m 2414[2mms[22m[39m
     [33m[2m✓[22m[39m [S3] emits delta-only MODIFIED spec template when living spec exists and ADDED when absent (en & zh-CN)[33m 614[2mms[22m[39m
     [33m[2m✓[22m[39m [S4] invalidates reuse & blocks live when living-spec guardrails change, surfaces proactive [Active Guardrails] radar, and emits Rust #[test] probe hint[33m 2807[2mms[22m[39m
 [32m✓[39m tests/verify-and-diff.test.ts [2m([22m[2m6 tests[22m[2m)[22m[33m 18559[2mms[22m[39m
   [32m✓[39m diff preview, content-tree fingerprinting & deterministic verifier [2m(6)[22m
     [33m[2m✓[22m[39m executes verification commands, rejects zero-command runs, and enforces streaming hang detection + CPU liveness + maxTimeoutMs[33m 15106[2mms[22m[39m
     [33m[2m✓[22m[39m content-tree fingerprint survives git add, git commit, and tasks.md checkoff, yet catches Chinese filename, spec, config, and non-Git edits[33m 3145[2mms[22m[39m

[2m Test Files [22m [1m[32m102 passed[39m[22m[90m (102)[39m
[2m      Tests [22m [1m[32m508 passed[39m[22m[2m | [22m[33m5 skipped[39m[90m (513)[39m
[2m   Start at [22m 12:24:51
[2m   Duration [22m 120.28s[2m (tests 98%, import 1%)[22m
```
- **Lint** (`npm run typecheck`): **PASS** (exit 0, 3627ms)
```text
> specrule@0.13.0 typecheck
> tsc --noEmit
```
- **Build** (`npm run build`): **PASS** (exit 0, 4923ms)
```text
> specrule@0.13.0 build
> tsc -p tsconfig.json
```

<!-- SPECRULE:REVIEW:START -->
### Two-Stage Review Record — 2026-12-28T04:27:02.857Z
- Workspace Fingerprint: `6cadbe87160e6d44`
- Artifacts Fingerprint: `bd57d77b4df9a856`
- Review Tier: `strict` (computed: `strict`, reviewer: `subagent`)
- Stage 1 Spec Compliance: PASS
- Stage 2 Code Quality: PASS
- Notes: Wave 4 security, lossless split, store tamper/junction, bounded guardrail regex (incl. promoted \\b end-boundary blind-probe fix) & L1 guard hardening verified across 102 suites
<!-- SPECRULE:REVIEW:END -->
