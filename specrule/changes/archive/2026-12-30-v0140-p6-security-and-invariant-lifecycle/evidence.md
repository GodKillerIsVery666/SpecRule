# Verification Evidence: v0140-p6-security-and-invariant-lifecycle

<!-- Machine-parsed section: keep headings and PASS/FAIL labels in English -->
### Verification Run — 2026-12-30T11:17:28.001Z
- Spec Validation: PASS (0 issue(s))
- Workspace Fingerprint: `734c5e391a81bbd8`
- **Test** (`npm test`): **PASS** (exit 0, 142550ms)
```text
     [33m[2m✓[22m[39m [S1] allows managed-block writes inside repos under symlinked OS/workspace ancestor dirs while still blocking in-repo deep symlinks[33m 1454[2mms[22m[39m
     [33m[2m✓[22m[39m [S2] allows trusted-base targeted RED specialization (cargo/vitest/pytest/go) with shell:false while blocking untrusted repos and injection/config flags[33m 4559[2mms[22m[39m
     [33m[2m✓[22m[39m [S3] tolerates benign additive top-level helpers (TS/Rust) and new describe blocks after RED while strictly blocking shadowing, hooks, and wrappers[33m 9033[2mms[22m[39m
     [33m[2m✓[22m[39m [S4] recognizes Chinese quick micro-spec scenario headings (`#### 场景 [S1]:`) without false MISSING_SCENARIO warnings[33m 3017[2mms[22m[39m
     [33m[2m✓[22m[39m [S5] echoes --allow-no-red waiver in STRICT PROBE_EVIDENCE_REQUIRED Next command hint without prematurely persisting waiver[33m 9794[2mms[22m[39m
     [33m[2m✓[22m[39m [S1] [S2] [S3] [S4] [S5] locks all 17 blind-probe regressions (decoy .git, out-of-boundary root, symlinked vitest RCE, Go ./... wildcard, describe default-arg / Python globals / Go init / TS return-type helper, Chinese duplicate/traceability, and shell-safe waiver echo)[33m 4993[2mms[22m[39m
 [32m✓[39m tests/verify-and-diff.test.ts [2m([22m[2m6 tests[22m[2m)[22m[33m 18804[2mms[22m[39m
   [32m✓[39m diff preview, content-tree fingerprinting & deterministic verifier [2m(6)[22m
     [33m[2m✓[22m[39m executes verification commands, rejects zero-command runs, and enforces streaming hang detection + CPU liveness + maxTimeoutMs[33m 15429[2mms[22m[39m
     [33m[2m✓[22m[39m content-tree fingerprint survives git add, git commit, and tasks.md checkoff, yet catches Chinese filename, spec, config, and non-Git edits[33m 3075[2mms[22m[39m

[2m Test Files [22m [1m[32m118 passed[39m[22m[90m (118)[39m
[2m      Tests [22m [1m[32m584 passed[39m[22m[2m | [22m[33m5 skipped[39m[90m (589)[39m
[2m   Start at [22m 19:15:02
[2m   Duration [22m 137.95s[2m (tests 98%, import 1%)[22m
```
- **Lint** (`npm run typecheck`): **PASS** (exit 0, 3165ms)
```text
> specrule@0.13.1 typecheck
> tsc --noEmit
```
- **Build** (`npm run build`): **PASS** (exit 0, 4286ms)
```text
> specrule@0.13.1 build
> tsc -p tsconfig.json
```

### Adversarial Probe Receipt — 2026-12-30T11:19:24.806Z
- Code Fingerprint: `734c5e391a81bbd8` (unchanged before/after probe)
- Probe Hash: `cb8c51d68ac2fe69` | Cases: 4 | Assertions: 12 | Result: **PASS** (exit 0, 2295ms)
- Files: specrule/changes/v0140-p6-security-and-invariant-lifecycle/.probes/__sr_probe_adversarial.test.ts
```text
[1m[30m[46m RUN [49m[39m[22m [36mv5.1.2 [39m[90mF:/ZcodeProject/SpecRule[39m

 [32m✓[39m specrule/changes/v0140-p6-security-and-invariant-lifecycle/.probes/__sr_probe_adversarial.test.ts [2m([22m[2m4 tests[22m[2m)[22m[32m 153[2mms[22m[39m

[2m Test Files [22m [1m[32m1 passed[39m[22m[90m (1)[39m
[2m      Tests [22m [1m[32m4 passed[39m[22m[90m (4)[39m
[2m   Start at [22m 19:19:23
[2m   Duration [22m 1.44s[2m (import 57%, transform 31%, tests 12%)[22m
```

<!-- SPECRULE:REVIEW:START -->
### Two-Stage Review Record — 2026-12-30T11:19:33.614Z
- Workspace Fingerprint: `734c5e391a81bbd8`
- Artifacts Fingerprint: `63edf255c5d1cef6`
- Review Tier: `strict` (computed: `strict`, reviewer: `subagent`)
- Stage 1 Spec Compliance: PASS
- Stage 2 Code Quality: PASS
- Notes: 盲探针4/4用例(12断言)通过(Hash cb8c51d68ac2fe69)。[S1]围栏防逃逸/HTML注释/null指纹拦截符合规格；[S2]尾置ignore/Disabled/Ignore及多层属性栈@spec解析符合规格；[S3]REMOVED不变量防复活/护栏拒删/短理由及近似标题拦截并升strict符合规格；[S4]仓外/软链契约路径与HEAD基线失败fail-closed符合规格。非阻断建议：1) delta-merger.invariantBlockHasGuardrail遇散文隔行提前break(护栏本身仍被baseGuardrails保底保留)；2) updateSpecIndex读living spec.md可改用readSafeLivingSpecMarkdown；3) scenario-scan尾置跳过扫描可兼容多行注解参数。
<!-- SPECRULE:REVIEW:END -->
