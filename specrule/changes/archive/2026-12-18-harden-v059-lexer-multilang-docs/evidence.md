# Verification Evidence: harden-v059-lexer-multilang-docs

<!-- Machine-parsed section: keep headings and PASS/FAIL labels in English -->
### Verification Run — 2026-12-18T13:38:42.640Z
- Spec Validation: PASS (0 issue(s))
- Workspace Fingerprint: `2226b13b9547be52`
- **Test** (`npm test`): **PASS** (exit 0, 50137ms)
```text
     [33m[2m✓[22m[39m [H2] rejects --local when specrule/config.yaml is Git-tracked and protects tracked skills, commands, and hooks on local install and uninstall[33m 10180[2mms[22m[39m
     [33m[2m✓[22m[39m [H3] prunes orphaned .agents/skills/specrule-* when switching to a dedicated-skills tool while keeping user skills and zero doctor drift[33m 1768[2mms[22m[39m
     [33m[2m✓[22m[39m [H4] supports --no-local and --no-gitignore-adapters on update to cleanly exit stealth/gitignore modes and remove managed blocks[33m 5591[2mms[22m[39m
     [33m[2m✓[22m[39m [H5] prefixes .git/info/exclude entries with git --show-prefix in a monorepo subdirectory so git status stays 100% clean[33m 2659[2mms[22m[39m
     [33m[2m✓[22m[39m [H6] detects ONLY gemini (not antigravity) when workspace contains .gemini or GEMINI.md[33m 495[2mms[22m[39m
     [33m[2m✓[22m[39m [H7] warns and skips non-object .claude/settings.json (null or array) without crashing or losing user data[33m 953[2mms[22m[39m
     [33m[2m✓[22m[39m [H8] aborts when explicit --tools resolves to zero valid tools, preserves config.tools, and reports 24 tools in CLI help[33m 1210[2mms[22m[39m
     [33m[2m✓[22m[39m [H9] shows untrusted commands in finish (exit 3 on store error), honors requireTdd: false, and propagates timeout exit codes 124/125[33m 14213[2mms[22m[39m
     [33m[2m✓[22m[39m [H10] does not persist --allow-no-red when a non-RED gate fails and omits [RED waived] when RED is valid[33m 5594[2mms[22m[39m
     [33m[2m✓[22m[39m [H14] invalidates disk fingerprint cache on same-millisecond same-size edits and preserves space-prefixed filenames[33m 576[2mms[22m[39m

[2m Test Files [22m [1m[32m19 passed[39m[22m[90m (19)[39m
[2m      Tests [22m [1m[32m99 passed[39m[22m[90m (99)[39m
[2m   Start at [22m 21:37:50
[2m   Duration [22m 46.85s[2m (tests 97%, import 2%, transform 1%)[22m
```
- **Lint** (`npm run typecheck`): **PASS** (exit 0, 2259ms)
```text
> specrule@0.5.9 typecheck
> tsc --noEmit
```
- **Build** (`npm run build`): **PASS** (exit 0, 2750ms)
```text
> specrule@0.5.9 build
> tsc -p tsconfig.json
```

<!-- SPECRULE:REVIEW:START -->
### Two-Stage Review Record — 2026-12-18T13:38:44.481Z
- Workspace Fingerprint: `2226b13b9547be52`
- Artifacts Fingerprint: `4063590e5780e7ad`
- Review Tier: `standard` (computed: `standard`, reviewer: `host`)
- Stage 1 Spec Compliance: PASS
- Stage 2 Code Quality: PASS
- Notes: SECOND_PASS: skipped (0 findings); verified 12 prod file(s), 8 scenario(s) mapped, 16 test(s) added.
<!-- SPECRULE:REVIEW:END -->
