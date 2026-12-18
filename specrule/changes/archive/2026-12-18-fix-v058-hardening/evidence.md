# Verification Evidence: fix-v058-hardening

<!-- Machine-parsed section: keep headings and PASS/FAIL labels in English -->
### Verification Run — 2026-12-18T12:06:31.385Z
- Spec Validation: PASS (0 issue(s))
- Workspace Fingerprint: `27a408ae611577dc`
- **Test** (`npm test`): **PASS** (exit 0, 43872ms)
```text
     [33m[2m✓[22m[39m [H2] rejects --local when specrule/config.yaml is Git-tracked and protects tracked skills, commands, and hooks on local install and uninstall[33m 8472[2mms[22m[39m
     [33m[2m✓[22m[39m [H3] prunes orphaned .agents/skills/specrule-* when switching to a dedicated-skills tool while keeping user skills and zero doctor drift[33m 1635[2mms[22m[39m
     [33m[2m✓[22m[39m [H4] supports --no-local and --no-gitignore-adapters on update to cleanly exit stealth/gitignore modes and remove managed blocks[33m 4618[2mms[22m[39m
     [33m[2m✓[22m[39m [H5] prefixes .git/info/exclude entries with git --show-prefix in a monorepo subdirectory so git status stays 100% clean[33m 2325[2mms[22m[39m
     [33m[2m✓[22m[39m [H6] detects ONLY gemini (not antigravity) when workspace contains .gemini or GEMINI.md[33m 416[2mms[22m[39m
     [33m[2m✓[22m[39m [H7] warns and skips non-object .claude/settings.json (null or array) without crashing or losing user data[33m 843[2mms[22m[39m
     [33m[2m✓[22m[39m [H8] aborts when explicit --tools resolves to zero valid tools, preserves config.tools, and reports 24 tools in CLI help[33m 1132[2mms[22m[39m
     [33m[2m✓[22m[39m [H9] shows untrusted commands in finish (exit 3 on store error), honors requireTdd: false, and propagates timeout exit codes 124/125[33m 13249[2mms[22m[39m
     [33m[2m✓[22m[39m [H10] does not persist --allow-no-red when a non-RED gate fails and omits [RED waived] when RED is valid[33m 5019[2mms[22m[39m
     [33m[2m✓[22m[39m [H14] invalidates disk fingerprint cache on same-millisecond same-size edits and preserves space-prefixed filenames[33m 456[2mms[22m[39m

[2m Test Files [22m [1m[32m18 passed[39m[22m[90m (18)[39m
[2m      Tests [22m [1m[32m91 passed[39m[22m[90m (91)[39m
[2m   Start at [22m 20:05:46
[2m   Duration [22m 40.99s[2m (tests 97%, transform 2%, import 1%)[22m
```
- **Lint** (`npm run typecheck`): **PASS** (exit 0, 2013ms)
```text
> specrule@0.5.8 typecheck
> tsc --noEmit
```
- **Build** (`npm run build`): **PASS** (exit 0, 2323ms)
```text
> specrule@0.5.8 build
> tsc -p tsconfig.json
```

### Adversarial Probe Receipt — 2026-12-18T12:11:30.002Z
- Code Fingerprint: `27a408ae611577dc` (unchanged before/after probe)
- Probe Hash: `2e0ba1129a330637` | Cases: 4 | Assertions: 11 | Result: **FAIL** (exit 1, 8207ms)
- Files: specrule/changes/fix-v058-hardening/.probes/__sr_probe_v058.test.ts
```text
[36m [2m❯[22m specrule/changes/fix-v058-hardening/.probes/__sr_probe_v058.test.ts:[2m146:97[22m[39m
    [90m144|[39m     process[33m.[39mexitCode [33m=[39m [34m0[39m[33m;[39m
    [90m145|[39m     [35mawait[39m [34mrunFinishCommand[39m([32m'ch-waive'[39m[33m,[39m { cwd[33m:[39m repo[33m,[39m json[33m:[39m [35mtrue[39m })[33m;[39m
    [90m146|[39m     expect({ code: process.exitCode, hasRed: out.join('\n').includes('…
    [90m   |[39m                                                                                                 [31m^[39m
    [90m147|[39m
    [90m148|[39m     cfg[33m.[39mworkflow[33m.[39mrequireTdd [33m=[39m [35mfalse[39m[33m;[39m

[31m[2m⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯[1/1]⎯[22m[39m


[2m Test Files [22m [1m[31m1 failed[39m[22m[90m (1)[39m
[2m      Tests [22m [1m[31m1 failed[39m[22m[2m | [22m[1m[32m3 passed[39m[22m[90m (4)[39m
[2m   Start at [22m 20:11:22
[2m   Duration [22m 7.26s[2m (tests 86%, import 9%, transform 5%)[22m
```

### Adversarial Probe Receipt — 2026-12-18T12:14:25.821Z
- Code Fingerprint: `27a408ae611577dc` (unchanged before/after probe)
- Probe Hash: `87dfd0d97e4aa262` | Cases: 4 | Assertions: 11 | Result: **PASS** (exit 0, 11453ms)
- Files: specrule/changes/fix-v058-hardening/.probes/__sr_probe_v058.test.ts
```text
[90mstderr[2m | specrule/changes/fix-v058-hardening/.probes/__sr_probe_v058.test.ts[2m > [22m[2mv0.5.8 blind adversarial probes[2m > [22m[2m[H2] --local 安装卸载对已跟踪技能/Hook 零写删、保留 specrule/、容忍数组 settings.json 且损坏配置中止
[22m[39m[33m  ! Skipped Git-tracked ".claude/skills/specrule-using/SKILL.md" in --local mode to keep git status clean.[0m
[33m  ! Skipped Git-tracked ".claude/hooks/specrule-session-start.mjs" in --local mode to keep git status clean.[0m

 [32m✓[39m specrule/changes/fix-v058-hardening/.probes/__sr_probe_v058.test.ts [2m([22m[2m4 tests[22m[2m)[22m[33m 10258[2mms[22m[39m
   [32m✓[39m v0.5.8 blind adversarial probes [2m(4)[22m
     [33m[2m✓[22m[39m [H4] Monorepo 子目录 --local 切回 --no-local 保留用户 CLAUDE.local.md 与 exclude 规则[33m 1901[2mms[22m[39m
     [33m[2m✓[22m[39m [H2] --local 安装卸载对已跟踪技能/Hook 零写删、保留 specrule/、容忍数组 settings.json 且损坏配置中止[33m 2938[2mms[22m[39m
     [33m[2m✓[22m[39m [H14] 指纹缓存防范同毫秒同长度改写与首空格文件名、纳入 quick spec.md 且剔除非数组 riskGlobs[33m 461[2mms[22m[39m
     [33m[2m✓[22m[39m [H10] finish --allow-no-red 在前置门禁失败时不提前落盘豁免，且 requireTdd=false 不触发 RED 拦截[33m 4956[2mms[22m[39m

[2m Test Files [22m [1m[32m1 passed[39m[22m[90m (1)[39m
[2m      Tests [22m [1m[32m4 passed[39m[22m[90m (4)[39m
[2m   Start at [22m 20:14:15
[2m   Duration [22m 10.56s[2m (tests 98%, import 1%, transform 1%)[22m
```

<!-- Machine-parsed section: keep headings and PASS/FAIL labels in English -->
### Verification Run — 2026-12-18T12:16:13.375Z
- Spec Validation: PASS (0 issue(s))
- Workspace Fingerprint: `27a408ae611577dc`
- **Test** (`npm test`): **PASS** (exit 0, 42172ms)
```text
     [33m[2m✓[22m[39m [H2] rejects --local when specrule/config.yaml is Git-tracked and protects tracked skills, commands, and hooks on local install and uninstall[33m 8156[2mms[22m[39m
     [33m[2m✓[22m[39m [H3] prunes orphaned .agents/skills/specrule-* when switching to a dedicated-skills tool while keeping user skills and zero doctor drift[33m 1554[2mms[22m[39m
     [33m[2m✓[22m[39m [H4] supports --no-local and --no-gitignore-adapters on update to cleanly exit stealth/gitignore modes and remove managed blocks[33m 4240[2mms[22m[39m
     [33m[2m✓[22m[39m [H5] prefixes .git/info/exclude entries with git --show-prefix in a monorepo subdirectory so git status stays 100% clean[33m 2212[2mms[22m[39m
     [33m[2m✓[22m[39m [H6] detects ONLY gemini (not antigravity) when workspace contains .gemini or GEMINI.md[33m 441[2mms[22m[39m
     [33m[2m✓[22m[39m [H7] warns and skips non-object .claude/settings.json (null or array) without crashing or losing user data[33m 815[2mms[22m[39m
     [33m[2m✓[22m[39m [H8] aborts when explicit --tools resolves to zero valid tools, preserves config.tools, and reports 24 tools in CLI help[33m 1005[2mms[22m[39m
     [33m[2m✓[22m[39m [H9] shows untrusted commands in finish (exit 3 on store error), honors requireTdd: false, and propagates timeout exit codes 124/125[33m 12962[2mms[22m[39m
     [33m[2m✓[22m[39m [H10] does not persist --allow-no-red when a non-RED gate fails and omits [RED waived] when RED is valid[33m 4631[2mms[22m[39m
     [33m[2m✓[22m[39m [H14] invalidates disk fingerprint cache on same-millisecond same-size edits and preserves space-prefixed filenames[33m 524[2mms[22m[39m

[2m Test Files [22m [1m[32m18 passed[39m[22m[90m (18)[39m
[2m      Tests [22m [1m[32m91 passed[39m[22m[90m (91)[39m
[2m   Start at [22m 20:15:29
[2m   Duration [22m 39.37s[2m (tests 99%, import 1%)[22m
```
- **Lint** (`npm run typecheck`): **PASS** (exit 0, 1958ms)
```text
> specrule@0.5.8 typecheck
> tsc --noEmit
```
- **Build** (`npm run build`): **PASS** (exit 0, 2273ms)
```text
> specrule@0.5.8 build
> tsc -p tsconfig.json
```

<!-- SPECRULE:REVIEW:START -->
### Two-Stage Review Record — 2026-12-18T12:16:14.882Z
- Workspace Fingerprint: `27a408ae611577dc`
- Artifacts Fingerprint: `1746b679bbdc22ce`
- Review Tier: `strict` (computed: `strict`, reviewer: `subagent`)
- Stage 1 Spec Compliance: PASS
- Stage 2 Code Quality: PASS
- Notes: Verified STRICT change (15 prod file(s), probe 4 cases / 11 assertions PASS).
<!-- SPECRULE:REVIEW:END -->
