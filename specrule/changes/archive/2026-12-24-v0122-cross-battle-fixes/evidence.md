# Verification Evidence: v0122-cross-battle-fixes

### Adversarial Probe Receipt — 2026-12-24T06:32:44.619Z
- Code Fingerprint: `d7c50c5734caa301` (unchanged before/after probe)
- Probe Hash: `0c7c367ef19c2097` | Cases: 4 | Assertions: 12 | Result: **FAIL** (exit 1, 5552ms)
- Files: specrule/changes/v0122-cross-battle-fixes/.probes/__sr_probe_v0122_blind_audit.test.ts
```text
[36m [2m❯[22m specrule/changes/v0122-cross-battle-fixes/.probes/__sr_probe_v0122_blind_audit.test.ts:[2m113:30[22m[39m
    [90m111|[39m   it('[S8] classifyRedOutput catches dotted Python/XML SyntaxError/Par…
    [90m112|[39m     const pyDotted = classifyRedOutput('builtins.SyntaxError: invalid …
    [90m113|[39m     [34mexpect[39m(pyDotted[33m.[39mquality)[33m.[39m[34mtoBe[39m([32m'invalid'[39m)[33m;[39m
    [90m   |[39m                              [31m^[39m
    [90m114|[39m
    [90m115|[39m     const xmlDotted = classifyRedOutput('xml.etree.ElementTree.ParseEr…

[31m[2m⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯[4/4]⎯[22m[39m


[2m Test Files [22m [1m[31m1 failed[39m[22m[90m (1)[39m
[2m      Tests [22m [1m[31m4 failed[39m[22m[90m (4)[39m
[2m   Start at [22m 14:32:40
[2m   Duration [22m 3.87s[2m (tests 54%, import 28%, transform 18%)[22m
```

### Adversarial Probe Receipt — 2026-12-24T06:35:15.807Z
- Code Fingerprint: `9b3d5535423ded5d` (unchanged before/after probe)
- Probe Hash: `0c7c367ef19c2097` | Cases: 4 | Assertions: 12 | Result: **FAIL** (exit 1, 4030ms)
- Files: specrule/changes/v0122-cross-battle-fixes/.probes/__sr_probe_v0122_blind_audit.test.ts
```text
[36m [2m❯[22m specrule/changes/v0122-cross-battle-fixes/.probes/__sr_probe_v0122_blind_audit.test.ts:[2m103:16[22m[39m
    [90m101|[39m     [35mconst[39m hookBody [33m=[39m fs[33m.[39m[34mreadFileSync[39m(installed[33m.[39mhookPath[33m![39m[33m,[39m [32m'utf8'[39m)[33m;[39m
    [90m102|[39m     [35mconst[39m match [33m=[39m hookBody[33m.[39m[34mmatch[39m([36m/grep -Ei "([^"]+)"/[39m)[33m;[39m
    [90m103|[39m     [35mconst[39m re [33m=[39m [35mnew[39m [33mRegExp[39m(match[33m![39m[[34m1[39m][33m![39m[33m,[39m [32m'i'[39m)[33m;[39m
    [90m   |[39m                [31m^[39m
    [90m104|[39m
    [90m105|[39m     [34mexpect[39m(re[33m.[39m[34mtest[39m([32m'.probes/blind.test.ts'[39m))[33m.[39m[34mtoBe[39m([35mtrue[39m)[33m;[39m

[31m[2m⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯[1/1]⎯[22m[39m


[2m Test Files [22m [1m[31m1 failed[39m[22m[90m (1)[39m
[2m      Tests [22m [1m[31m1 failed[39m[22m[2m | [22m[1m[32m3 passed[39m[22m[90m (4)[39m
[2m   Start at [22m 14:35:12
[2m   Duration [22m 2.54s[2m (tests 80%, import 10%, transform 10%)[22m
```

### Adversarial Probe Receipt — 2026-12-24T06:35:58.987Z
- Code Fingerprint: `3e3e4a3c23b0f397` (unchanged before/after probe)
- Probe Hash: `0c7c367ef19c2097` | Cases: 4 | Assertions: 12 | Result: **PASS** (exit 0, 4000ms)
- Files: specrule/changes/v0122-cross-battle-fixes/.probes/__sr_probe_v0122_blind_audit.test.ts
```text
[1m[30m[46m RUN [49m[39m[22m [36mv5.1.2 [39m[90mF:/ZcodeProject/SpecRule[39m

 [32m✓[39m specrule/changes/v0122-cross-battle-fixes/.probes/__sr_probe_v0122_blind_audit.test.ts [2m([22m[2m4 tests[22m[2m)[22m[33m 2014[2mms[22m[39m
   [32m✓[39m v0122 blind adversarial audit [2m(4)[22m
     [33m[2m✓[22m[39m [S2] Invariant: rejects guardrail migration into hidden dir or junctioned living specs dir[33m 1280[2mms[22m[39m
     [33m[2m✓[22m[39m [S5] git-guard blocks quoted root .probes/ path emitted on tab/quote filenames[33m 704[2mms[22m[39m

[2m Test Files [22m [1m[32m1 passed[39m[22m[90m (1)[39m
[2m      Tests [22m [1m[32m4 passed[39m[22m[90m (4)[39m
[2m   Start at [22m 14:35:56
[2m   Duration [22m 2.59s[2m (tests 85%, transform 7%, import 7%)[22m
```

### Adversarial Probe Receipt — 2026-12-24T07:08:22.027Z
- Code Fingerprint: `2e174cf7318b99d8` (unchanged before/after probe)
- Probe Hash: `0c7c367ef19c2097` | Cases: 4 | Assertions: 12 | Result: **PASS** (exit 0, 4484ms)
- Files: specrule/changes/v0122-cross-battle-fixes/.probes/__sr_probe_v0122_blind_audit.test.ts
```text
[1m[30m[46m RUN [49m[39m[22m [36mv5.1.2 [39m[90mF:/ZcodeProject/SpecRule[39m

 [32m✓[39m specrule/changes/v0122-cross-battle-fixes/.probes/__sr_probe_v0122_blind_audit.test.ts [2m([22m[2m4 tests[22m[2m)[22m[33m 2304[2mms[22m[39m
   [32m✓[39m v0122 blind adversarial audit [2m(4)[22m
     [33m[2m✓[22m[39m [S2] Invariant: rejects guardrail migration into hidden dir or junctioned living specs dir[33m 1505[2mms[22m[39m
     [33m[2m✓[22m[39m [S5] git-guard blocks quoted root .probes/ path emitted on tab/quote filenames[33m 768[2mms[22m[39m

[2m Test Files [22m [1m[32m1 passed[39m[22m[90m (1)[39m
[2m      Tests [22m [1m[32m4 passed[39m[22m[90m (4)[39m
[2m   Start at [22m 15:08:18
[2m   Duration [22m 2.80s[2m (tests 90%, import 5%, transform 5%)[22m
```

<!-- Machine-parsed section: keep headings and PASS/FAIL labels in English -->
### Verification Run — 2026-12-24T07:12:35.328Z
- Spec Validation: PASS (0 issue(s))
- Workspace Fingerprint: `2e174cf7318b99d8`
- **Test** (`npm test`): **PASS** (exit 0, 198396ms)
```text
     [33m[2m✓[22m[39m previews Delta Spec merge diffs against existing living specs without mutating files[33m 322[2mms[22m[39m
     [33m[2m✓[22m[39m executes verification commands, rejects zero-command runs, and enforces streaming hang detection + CPU liveness + maxTimeoutMs[33m 16324[2mms[22m[39m
     [33m[2m✓[22m[39m content-tree fingerprint survives git add, git commit, and tasks.md checkoff, yet catches Chinese filename, spec, config, and non-Git edits[33m 5306[2mms[22m[39m
 [32m✓[39m tests/v0120-post-compaction-eval.test.ts [2m([22m[2m1 test[22m[2m)[22m[33m 92922[2mms[22m[39m
   [32m✓[39m v0.12.0 black-box CLI post-compaction deterministic behavioral evaluation [2m(1)[22m
     [33m[2m✓[22m[39m [S4] executes scripts/eval-post-compaction.mjs across all 5 adversarial scenarios with 0 false positives[33m 92920[2mms[22m[39m
 [32m✓[39m tests/v0105-legacy-syntax-longevity.test.ts [2m([22m[2m4 tests[22m[2m)[22m[33m 114924[2mms[22m[39m
   [32m✓[39m v0.10.5 legacy syntax hardening, Week-3 longevity guards & multi-module manual-cmd advisor [2m(4)[22m
     [33m[2m✓[22m[39m [S3] passes 30-consecutive-archive Week-3 longevity stress test with bounded context injection, deduplicated invariants, preserved contractTests, and read-only doctor bloat warning[33m 111391[2mms[22m[39m
     [33m[2m✓[22m[39m [S4] generates read-only copy-paste multi-module manual-cmd YAML snippets (Maven, Gradle, C#, C++) without touching config.yaml or false-triggering single-module repos[33m 3474[2mms[22m[39m

[2m Test Files [22m [1m[32m90 passed[39m[22m[90m (90)[39m
[2m      Tests [22m [1m[32m426 passed[39m[22m[2m | [22m[33m5 skipped[39m[90m (431)[39m
[2m   Start at [22m 15:09:15
[2m   Duration [22m 189.51s[2m (tests 99%, import 1%)[22m
```
- **Lint** (`npm run typecheck`): **PASS** (exit 0, 4743ms)
```text
> specrule@0.12.2 typecheck
> tsc --noEmit
```
- **Build** (`npm run build`): **PASS** (exit 0, 5750ms)
```text
> specrule@0.12.2 build
> tsc -p tsconfig.json
```

<!-- SPECRULE:REVIEW:START -->
### Two-Stage Review Record — 2026-12-24T07:12:59.746Z
- Workspace Fingerprint: `2e174cf7318b99d8`
- Artifacts Fingerprint: `9cff06b65480e64d`
- Review Tier: `strict` (computed: `strict`, reviewer: `subagent`)
- Stage 1 Spec Compliance: PASS
- Stage 2 Code Quality: PASS
- Notes: Helium独立红队盲审3高危+5中危全部修复，一字未改盲探针0c7c367ef19c2097从4/4 FAIL翻绿4/4 PASS(12断言)并晋升永久测试；4模型圆桌v96(Opus5.6×Fable5.2×Helium×Neon)4/4一致GO；跨模型零喂答案复测达标。
<!-- SPECRULE:REVIEW:END -->
