# SpecRule Architecture

SpecRule is a deterministic **SDD (Spec-Driven Development) × TDD (Test-Driven Development)** engine built to solve the four core failure modes of AI coding agents:

| AI Coding Failure Mode | How SpecRule Solves It |
| :--- | :--- |
| **Fragmented plans & cross-session drift** (`docs/plans/`, stale markdown) | Single Source of Truth under `specrule/changes/<id>/` & `specrule/specs/`, indexed in `spec-index.json` with bound `contractTests` and 4-point proactive `Invariant` injection + `PreToolUse` guard hook. |
| **Happy-path bias & post-hoc shallow tests** | Explicit `[S1]` happy + `[S2]` negative/boundary scenarios, mechanically verified `verify --red` assertion-stream receipts, and zero-YAML 2A scenario traceability. |
| **Self-review blind spots on high-risk code** | Hard/soft `STRICT` path+content risk tiering with purity escape, plus CLI-owned `specrule probe <id>` isolated blind adversarial probes (`<=1` file, `<=4` cases, `<=12` assertions, tamper-evident receipts, `--promote`). |
| **Heavy ceremony on small/routine changes** | Risk-calibrated profiles (`quick` 10-line micro-spec, `standard` lean 2-file flow) and single-command `specrule finish <id>` closure + `specrule abandon <id>` stale-change recovery. |

## Repository Layout

```text
SpecRule/
├── bin/specrule.js               # Executable CLI entry (specrule / sr)
├── scripts/
│   ├── check-file-size.mjs       # CI single-file line-count guard (100% src/ <= 800 lines, 700-line soft warning, zero legacy src/ ratchets)
│   └── check-cycles.mjs          # CI TS-AST dependency guard (0 runtime cycles + 0 segment-level case-sensitive import mismatches across src/)
├── skills/specrule-*/SKILL.md    # 10 canonical Agent Skills (English Logic Core + Language Protocol)
├── hooks/
│   ├── session-start.mjs         # Cross-platform SessionStart bootstrap hook (Win/macOS/Linux)
│   ├── pre-tool-guard.mjs        # Cross-platform PreToolUse conflicting-plan & read-only .stores guard
│   └── hooks.json                # Claude Code plugin hook manifest
├── .claude-plugin/               # Native Claude Code plugin & marketplace manifests
├── plugin.json & hooks.json      # Native Antigravity plugin manifest & root hooks
├── rules/AGENTS.md               # Antigravity plugin rule
├── examples/                     # Complete bilingual end-to-end change examples (zh & en)
├── specrule/                     # SpecRule's own dogfooded Living Specs
├── src/
│   ├── core/                     # Modularized engine (70 cohesive <=800-line submodules behind thin facades)
│   │   ├── mcp/                  # 6 submodules: zero-dep stdio MCP server (NDJSON + Content-Length framing, root/worktree containment, sanitized child queue & error extraction)
│   │   ├── red-receipt/          # 18 submodules: LanguageDriver (8 langs), out-of-repo JVM launcher, lexical guards, RED->GREEN conservation
│   │   ├── probe-runner/         # 14 submodules: isolated blind probe audit, multi-lang native runners (incl. C#, Maven & Gradle JVM), safe mount & --promote
│   │   ├── worktree-manager/     # 6 submodules: slice write-set globs, lifecycle, cross-machine path safety & atomic cleanup
│   │   ├── change-manager/       # 8 submodules: lifecycle, review snapshot/refresh, defer policy & archive sync
│   │   ├── traceability/         # 5 submodules: [Sn] scenario scan, multi-lang test counter & Rust/polyglot diff audit
│   │   ├── review-planner/       # 5 submodules: risk-tiering rules, workspace diff, plan engine & review brief builder
│   │   ├── spec-index/           # 5 submodules: living spec index, contract directives, external store sync & integrity checks
│   │   ├── validator/            # 3 submodules: metadata normalization, cross-change conflicts & change/living-spec validator
│   │   └── git-commits-anchor.ts # Baseline anchor capture, cross-machine merge-base degradation & atomic reanchor
│   ├── adapters/                 # 24-tool adapter registry (10 verified core + 14 experimental community) & modular installer/ (5 submodules)
│   ├── skills/                   # Skill + reference loader & host-aware slash command renderer
│   ├── commands/                 # 26 CLI subcommands (5 daily core flow + 21 advanced governance, MCP & ops; modular verify/ & finish/)
│   └── i18n/                     # Bilingual CLI messages (en / zh-CN) + system locale detection
└── tests/                        # Fast unit suites (`npm run test:fast`) + full Git/Worktree E2E suites (`npm test`)
```

## Dual-Layer Language Protocol

Why keep skill rules in English while supporting full Chinese workflows?
1. Frontier and open-weight coding models exhibit the highest adherence to crisp English procedural constraints (`IRON LAW`, `HARD GATE`, `MUST`, `NEVER`, `RED → GREEN → REFACTOR`).
2. `specrule/config.yaml` (`language: zh-CN | en | auto`) instructs the agent to conduct all discussions, proposals, designs, spec prose, task lists, and review summaries in the user's configured language.
3. Both English (`### Requirement:`, `#### Scenario:`) and Chinese (`### 需求:`, `#### 场景:`) spec headings are accepted by `src/core/spec-parser.ts`, keeping deterministic validation, diff preview, and delta merging rock-solid in either language.

## Deterministic Delta Spec Merger

`src/core/delta-merger.ts` applies delta operations in strict, reproducible order:
1. `RENAMED` → renames existing requirement headings in-place
2. `REMOVED` → deletes retired requirements (fails fast if target does not exist)
3. `MODIFIED` → replaces existing requirements atomically (fails fast if missing)
4. `ADDED` → appends new requirements (fails fast on duplicate names)

Untouched living requirements, document preambles, and trailing notes are preserved verbatim.
