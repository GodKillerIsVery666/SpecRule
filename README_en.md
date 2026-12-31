# SpecRule

[简体中文](./README.md) | **English**

[![npm version](https://img.shields.io/npm/v/specrule.svg)](https://www.npmjs.com/package/specrule)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](./LICENSE)
[![Node.js >= 20](https://img.shields.io/badge/Node.js-%3E%3D20-339933.svg)](https://nodejs.org)

> **In one sentence**: SpecRule is an open-source **SDD + TDD engineering framework** for AI coding agents — combining executable living specs, mechanically verified TDD RED-to-GREEN receipts, scenario-to-test traceability, risk-tiered review, and isolated adversarial probes into one lean workflow across 24 AI coding tools (with Zero-Command Natural Dialogue and single-language consistency).
>
> **Zero-Command Experience**: In daily use, simply talk to your AI agent in natural language — no need to memorize all 26 CLI subcommands (the core loop is just 5 commands: `init`, `new`, `verify`, `finish`, `status`).

**SDD (Spec-Driven Development) × TDD (Test-Driven Development)** — a deterministic CLI-enforced quality engine for AI coding agents.

---

## Why SpecRule?

In AI-assisted coding, relying on ad-hoc prompts or prose-only rules leads to **silent requirement guessing, happy-path-only tests, cross-session contract drift, and shallow test suites that miss real bugs**.

SpecRule unites **SDD (Spec-Driven Development)** and **TDD (Test-Driven Development)** into one mechanically verifiable causal loop:

| Layer | Bare Vibe Coding | Prose-Only Rule Files | **SpecRule (SDD × TDD Causal Engine)** |
| :--- | :---: | :---: | :--- |
| **Executable Living Specs & Brownfield Evolution** | None; cross-session drift | Stale docs detached from code | **`specrule/specs/` + `spec-index.json`**: atomic delta merges + bound `contractTests` anti-shrink guard + 4-point proactive `Invariant` injection |
| **Ambiguity Clarification & Negative Boundaries** | Guesses silently, happy-path bias | Prompt-only reminders | **Explicit `[S1]` happy + `[S2]` negative/boundary scenarios** + `Invariant` checks; unmapped scenarios block closure |
| **Mechanically Verified TDD (`RED → GREEN`)** | Tests written after code | Honor-system prose | **`verify --red`** snapshots failing assertion token streams & production code hash; GREEN proves prod changed without weakening RED assertions |
| **Risk-Calibrated Profiles (Zero Unnecessary Friction)** | No guardrails | One-size-fits-all overhead | **`quick`** (10-line micro-spec + no `--red` + 1-step `finish`) / **`standard`** (1-step `finish` on 0 findings) / **`strict`** (hard security/concurrency gate) |
| **Isolated Adversarial Probes (High-Risk Domains)** | Same-context blind spots | Prompt roleplay | **CLI first-class `specrule probe <id>`**: isolated blind probes (bans `tests/` imports, hard size caps, tamper-evident receipt, `--promote` into `tests/`) |
| **Parallel Worktree Isolation & Multi-Repo Stores** | Concurrent edits collide; cross-repo rules drift | No write-set guard or shared stores | **`specrule worktree` + `--touch` / `[files:]`** static write-set conflict guard & safe merge + on-demand **`subagent-playbook.md`** (0 overhead on 1–2 file tasks) + **`stores:`** read-only multi-repo shared spec caching & `Invariant` auto-injection |
| **Native Chinese Docs + Chat Flow Prompting** | Ad-hoc | Mostly English-only | **Dual-Layer Language Protocol** (English commands & logic core + user-language docs + inline 3-line flow banner) |
| **Clean Non-Destructive Uninstall** | — | Manual cleanup | **`specrule uninstall`** strips managed blocks only, preserving user rules and business specs (`--gitignore-adapters` supported) |

---

## SDD × TDD Core Loop

```text
1. Explore & Clarify   (/sr:explore)    → Inspect auto-injected living Invariants, clarify ambiguities, choose quick / full
2. Spec Modeling       (specrule new)   → quick: 10-line micro spec.md; full: concise proposal (<=15L) + Delta Spec ([S1]/[S2]/Invariant)
3. Verified TDD        (verify --red)   → full: write [S1]/[S2]-tagged failing tests -> record RED receipt -> implement preserving assertions
4. 1-Step Closure      (specrule finish)→ light/standard with 0 findings: verify + traceability + contract guard + review + archive in 1 command
5. Blind Probe (Strict)(specrule probe) → strict auth/concurrency/payment changes stop for 1 isolated blind probe receipt (<=4 cases, <=12 expect)
6. Living Spec Sync    (specrule archive)→ Atomically merge into specrule/specs/, bind contractTests baselines, auto-inject into future sessions
```

### Single Source of Truth Layout

```text
specrule/
├── config.yaml                  # Language protocol, default mode (full|quick), guard mode, tools, verification commands
├── project.md                   # Shared project architecture, conventions, and verification commands
├── local-rules.md               # Optional private working agreements (git-excluded), top-injected across compaction
├── spec-index.json              # Living-spec radar: mapped paths, Invariants, bound contractTests baselines & decisions
├── specs/                       # Durable Living Specs (system source of truth)
│   └── <capability>/spec.md
└── changes/                     # Active work (protected by PreToolUse guard + archive audit against competing dirs)
    ├── <change-id>/
    │   ├── .specrule.yaml       # Change metadata, mode, verified fingerprint, RED summary, probe receipt & review record
    │   ├── spec.md              # 10-line micro-spec (quick mode)
    │   ├── proposal.md          # Concise goal & scope (full mode, <=15 lines)
    │   ├── specs/<cap>/spec.md  # Delta Specs: ADDED / MODIFIED / REMOVED / RENAMED + [S1]/[S2] + Invariant
    │   ├── tasks.md / design.md # Optional
    │   ├── .red-receipt.json    # Mechanically verifiable TDD RED assertion snapshot & prod fingerprint
    │   ├── .review-brief.md     # Compact review packet auto-written by verify/finish (with Diff-to-Test X-Ray)
    │   └── evidence.md          # Timestamped command proofs & review log
    ├── archive/                 # Completed changes archived as YYYY-MM-DD-<change-id>/
    └── abandoned/               # Stale/superseded changes cleaned via `specrule abandon`
```

See complete worked examples in [`examples/add-jwt-refresh-en/`](./examples/add-jwt-refresh-en/) and [`examples/add-jwt-refresh-zh/`](./examples/add-jwt-refresh-zh/).

---

## Supported AI Coding Tools (10 Verified Core + 14 Experimental Community Adapters)

SpecRule synchronizes tool-specific skills, subagent `references/` templates, `/sr:*` slash commands, cross-platform hooks, native plugins, and safe `<!-- SPECRULE:START/END -->` managed instruction blocks. By default, `specrule init` auto-detects your active agent environment and generates `.agents/skills/` **on demand** only when needed (`skillsDir === null` or `--symlink`).

> **Honest verification status**: **10 core adapters (Claude Code, OpenAI Codex CLI, Antigravity, Gemini CLI, GitHub Copilot, Trae, Qoder, DeepSeek Harness (DSH), ZCode, Universal) are end-to-end `verified`** (including Level-2 real GUI/Desktop session proofs for `GitHub Copilot Desktop 1.8.0`, `Trae CN 3.4.18`, `Qoder 0.6.11`, `DSH 0.3.0-rc.4`, and `ZCode 4.2.1` — see [`docs/verification/adapter-verification-v090.md`](./docs/verification/adapter-verification-v090.md)); the remaining **14 adapters remain `experimental` / `community`** (`experimental: true` in `specrule tools --json`) until real GUI client session loading evidence is recorded under [`docs/verification/gui-ide-verification-protocol.md`](./docs/verification/gui-ide-verification-protocol.md) — PRs and real-device reports are welcome.
>
> **Transparent Enforcement Tiers (`L0` / `L1` / `L2`, exposed via `specrule tools --json`)**:
> - **`L2` Native Host Hooks (`L2-native-hooks`, 2 adapters: `claude`, `antigravity`)**: Native plugin manifests + `SessionStart` / `PreToolUse` lifecycle hooks for automatic living-spec injection and conflicting-directory interception.
> - **`L1` Cross-Host Git Hooks (`L1-git-hooks`, opt-in)**: Run `specrule git-guard install` to add a non-destructive managed `pre-commit` guard blocking `.probes/`, conflicting dirs, and `.stores/` (skips Husky safely by default; pass `--husky` for opt-in non-destructive chaining); `PreToolUse`-capable hosts also support opt-in `workflow.guardDestructiveGit: true`.
> - **`MCP` Cross-Host Protocol Server (`specrule mcp`, zero extra dependencies)**: Built-in local-only `stdio` MCP server (NDJSON + `Content-Length` framing, 5 read-only + 3 governed write tools, plus `--read-only` mode) so Cursor, Codex, Windsurf, Copilot, Trae, Qoder, Claude, and any MCP client can invoke SpecRule's living-spec radar and verification gates directly (strictly anchored to `--root` and live Git worktrees, blocking privilege-waiver flags, zero open network ports).
> - **`L0` Soft Rules & Skills (`L0-soft-rules`, remaining 22 adapters)**: Static rules, skills, and slash commands guiding the agent to invoke SpecRule's CLI verification gates (no native host hook interception).

### Tier 1 — Flagship Core & Open Standard (10 `verified` adapters)
- **Claude Code** (`claude`): `.claude/skills/`, `/sr:*` slash commands (`.claude/commands/sr/`), cross-platform `SessionStart` + `PreToolUse` hooks (`.claude/hooks/` + safe `.claude/settings.json` merge), `CLAUDE.md`, plus native `.claude-plugin/plugin.json` & `marketplace.json`
- **OpenAI Codex CLI** (`codex`): `.agents/skills/` + `AGENTS.md`
- **Antigravity** (`antigravity`): `.agents/skills/` + native `.agents/plugins/specrule/` (`plugin.json`, `hooks.json`, `rules/AGENTS.md`) + `AGENTS.md`
- **Gemini CLI** (`gemini`): `.gemini/skills/` (live verified with `gemini 0.65.0` discovering 10/10 `[Enabled]` skills) + `GEMINI.md`
- **GitHub Copilot** (`copilot`): `.github/skills/`, `.github/prompts/`, `.github/copilot-instructions.md` (first Western desktop/GUI client verified via Level-2 real isolated worktree session on `GitHub Copilot Desktop 1.8.0`, 23/23 SHA-256 intact, `.github/instructions/user-custom.instructions.md` preserved)
- **Trae / Trae CN** (`trae`): `.trae/skills/`, `.trae/commands/`, `.trae/rules/specrule.md` (first GUI IDE adapter passing both Level-1 hygiene and Level-2 real GUI session SDD×TDD closure on `Trae CN 3.4.18`)
- **Qoder** (`qoder`): `.qoder/skills/`, `.qoder/commands/`, `.qoder/rules/specrule.md`, plus native `.qoder-plugin/plugin.json` (Level-2 real GUI session verified on `Qoder 0.6.11`, 23/23 SHA-256 intact)
- **DeepSeek Harness (DSH)** (`dsh`): `.dsh/skills/` + `AGENTS.md` + lowercase/read-only `pre-tool-guard.mjs` support (Level-2 real GUI session verified on `DSH 0.3.0-rc.4`, 15/15 SHA-256 intact, `AGENTS.local.md` preserved)
- **ZCode / Z.ai** (`zcode`): `.zcode/skills/` + `AGENTS.md` + native `.zcode-plugin/plugin.json` (Level-2 real GUI session verified on `ZCode 4.2.1`, 15/15 SHA-256 intact, `.zcode/user-custom.md` preserved)
- **Universal** (`universal`): open cross-tool standard (`.agents/skills/` + `AGENTS.md`)

### Tier 2 — Global Mainstream (8 `community / experimental` adapters)
- **OpenCode** (`opencode`), **Devin** (`devin`, tuned for `<16 KiB` `AGENTS.md` budget), **Cursor** (`cursor`, `.cursor/rules/specrule.mdc` + `.cursor/commands/`), **Windsurf** (`windsurf`, rules + workflows), **Cline** (`cline`), **Roo Code** (`roo`), **Amp** (`amp`), **Pi Coding Agent** (`pi`, `.pi/skills` + `AGENTS.md`)

### Tier 3 — Additional Chinese AI Coding Agents (6 `community / experimental` adapters)
- **CodeBuddy** (`codebuddy`), **Qwen Code** (`qwen`), **Kimi Code CLI** (`kimi`), **Tongyi Lingma** (`lingma`), **Baidu Comate** (`comate`), **iFlow CLI** (`iflow`)

---

## Multi-Language Support Matrix (Zero-Dependency Lexical Scanner)

SpecRule uses a lightweight, zero-dependency lexical scanner (preserving string/URL/template/regex literals before brace matching & comment stripping — no heavy native/WASM tree-sitter binaries) across 8 languages plus a universal `@spec Sn` fallback.

> **Honest Engineering Boundary**: The zero-dependency lexical scanner and RED conservation guardrails are **deterministic engineering guardrails against accidental AI drift, silent test deletion, and assertion weakening** — not a full AST or adversarial security sandbox against deliberate obfuscated bypasses. Built-in patterns cover standard assertions plus Java Mockito `verify(`, C# FluentAssertions `.Should()`, and JS `expect.soft`/`expect.assertions`/`expect.extend`; custom helper assertions (e.g. `checkCase(...)`) can be added via `verification.extraAssertionPatterns` in `specrule/config.yaml` (ReDoS-guarded).

| Language | Auto-Detected Verification | `[Sn]` Traceability & Block Extraction | Assertion & RED Conservation | Adversarial Probes (`specrule probe`) |
| :--- | :---: | :---: | :---: | :--- |
| **JavaScript / TypeScript** | npm / pnpm / yarn / bun (`bun run`) | `it` / `test` (incl. single-line arrows) | `expect` / `assert` | Auto-runs Vitest or `node --test` |
| **Python** | `pyproject.toml` (`pytest` / `ruff`) | `def test_*` (incl. `unittest.TestCase`) | bare `assert` / `self.assert*` / `pytest.raises` | Auto-runs `pytest`; falls back to `python -B -m unittest discover` with zero `__pycache__` when `pytest` is absent or `unittest` is configured |
| **Go** | `go.mod` (`go test` / `go vet` / `go build`) | `func Test*` / `t.Run` | `t.Error`/`t.Fatal` / `require.*`/`assert.*` | Package-dir temp copy + `go test` (`finally` cleanup) |
| **Rust** | `Cargo.toml` (`cargo test`/`clippy`/`build`) | `#[test]` / `#[tokio::test]` | `assert!` / `assert_eq!` / `assert_ne!` | Zero-config temp integration test mount (`tests/sr_probe_exec_*.rs`) + `cargo test --test` (zero `Cargo.toml` edits, `finally` cleanup) |
| **C / C++** | `CMakeLists.txt` (`ctest` / `cmake --build`) | `void test_*` / `TEST` / `TEST_F` / `TEST_CASE` | `TEST_ASSERT_*` / `EXPECT_*` / `ASSERT_*` / `REQUIRE` (incl. trusted `ctest -R` RED specialization) | `manual-cmd` *(intentional boundary: SpecRule never mutates `CMakeLists.txt`)* — safe `probeTargetDir` mount + `--cmd` or trusted `probeCommand` (`finally` cleanup) |
| **C# / .NET** | `*.sln` / `*.csproj` (`dotnet test`/`build`) | `[Fact]` / `[Theory]` / `[Test]` / `[TestMethod]` | `Assert.*` (incl. trusted `dotnet test --filter` RED specialization) | `native` for unambiguous single SDK-style test `.csproj` (`shell: false` `dotnet test --filter`, blocks `partial`/class collisions & 0-test false-greens; multi-project fails closed to `probeTargetDir`) |
| **Java / Kotlin** | `pom.xml` / `build.gradle*` (`mvn`/`gradle`) | `@Test` | `Assertions.*` / `Assert.*` (out-of-repo `shell: false` launcher, trusted `mvn -Dtest=` / `gradle --tests` RED specialization) | `native` for unambiguous single-module Maven & Gradle repos (`shell: false` auto-mount with anchored Surefire checks & fresh Gradle `TEST-<fqn>.xml` verification; multi-module/hybrid fails closed to `manual-cmd`) |
| **Any other language** (Zig/Swift/Ruby/PHP/Lua…) | Custom commands in `specrule/config.yaml` | Universal `@spec S1` comment marker in test files | File-level SHA-256 conservation | `--cmd "<native test cmd>"` |

---

## Dual-Layer Language Protocol (Chinese + Highest Instruction Fidelity)

Configure `language: zh-CN` (or `en` / `auto`) in `specrule/config.yaml`:
- **English Commands & Logic Core**: All CLI/slash commands and core skill rules keep crisp, unambiguous English procedural directives (`IRON LAW`, `HARD GATE`, `RED → GREEN → REFACTOR`) for maximum compliance across Claude, GPT/Codex, Gemini, DeepSeek, Qwen, GLM, MiMo, and Kimi models.
- **User-Language Docs & Chat Flow Prompting**: Agents converse and author `proposal.md`, `specs/`, and review notes in your configured language (e.g., Simplified Chinese) with automatic 3-line progress banners, while `specrule validate`, `diff`, `finish`, and `archive` parse both English and Chinese spec headings (`### Requirement:` / `### 需求:`, `#### Scenario [S1]:` / `#### 场景 [S1]:`, `### Invariant:` / `### 不变量:`).

---

## Quick Start

> Requirements: **Node.js >= 20.0.0**. Published directly on npm (`specrule`, with SLSA provenance) — zero local compilation required.

```bash
# Option 1 (Recommended — Official npm, instant & prebuilt):
npx specrule init
# or install globally:
npm install -g specrule

# Option 2 (Fallback — GitHub Release prebuilt tarball without npm registry):
npm install -g https://github.com/GodKillerIsVery666/SpecRule/releases/latest/download/specrule.tgz

# Auto-detect active agent environment (generates ONLY the active/detected tool's folder, zero unrequested vendor clutter)
specrule init --yes

# Safe non-destructive refresh (protects user-edited skills by default; preview with --dry-run)
specrule update --dry-run
specrule update

# Personal zero-footprint local stealth mode (writes to .git/info/exclude; never touches .gitignore or Git-tracked files)
specrule init --yes --local

# Team-shared init: Flagship trio + ZCode + Trae in Chinese (with managed .gitignore adapter entries)
specrule init --yes --tools flagship,zcode,trae --lang zh-CN --gitignore-adapters

# Non-interactive: All 24 supported tools
specrule init --yes --tools all
```

### Cross-Host Zero-Dependency MCP Server (`specrule mcp`)

Connect any MCP-capable host (Cursor, Claude Code, Codex CLI, Trae, Windsurf, GitHub Copilot, Qoder, etc.) with zero extra dependencies and zero network ports — print a ready-to-paste `stdio` config snippet without modifying any file:

```bash
# Print host-ready MCP config snippet (cursor|claude|codex|trae|windsurf|copilot|qoder|generic)
specrule mcp --print-config claude
specrule mcp --print-config cursor
specrule mcp --print-config codex

# Read-only mode (exposes ONLY the 5 read-only tools: context, status, handoff, doctor, validate)
specrule mcp --print-config cursor --read-only
```

By default `specrule mcp` exposes **8 governed tools** (5 read-only: `specrule_context`, `specrule_status`, `specrule_handoff`, `specrule_doctor`, `specrule_validate`; 3 write-governed: `specrule_new`, `specrule_verify`, `specrule_finish`). Write calls run serialized in isolated child processes, hard-block waiver flags (`--trust`, `--allow-no-red`, `--override-tier`, `--force`), and stop high-risk `STRICT` changes cleanly at `PROBE_EVIDENCE_REQUIRED`.

### Zero-Command Natural Dialogue (Autopilot Mode)

Once `specrule init` has run, **you never need to memorize or type `/sr:*` or `specrule ...` commands** — just talk to your AI coding agent in plain language:

- **Small localized fixes** (e.g., *"Fix the CSV quote escaping bug"*): the agent automatically runs the `quick` loop underneath (micro-spec → boundary tests → fix → `finish` archive) and reports the verified result.
- **New features, ambiguous work, or high-risk domains** (e.g., *"Add idempotent refund handling with concurrency protection"*): the agent presents 2–5 plain-language rules + 1 non-negotiable `Invariant` for a quick confirmation, then runs the entire `new` → delta spec → TDD RED receipt → implementation → blind probe (if `strict`) → `finish` pipeline automatically under the hood.

### Core CLI Commands (Executed automatically by AI agents; optional for manual inspection, shorthand `sr`)

| Command | Description |
| :--- | :--- |
| `specrule init [--local\|--gitignore-adapters]` | Initialize `specrule/` & tool adapters (`--local` hides everything in `.git/info/exclude` with zero repo footprint; `--gitignore-adapters` ignores mirrored adapters) |
| `specrule update [--local\|--no-local\|--gitignore-adapters\|--no-gitignore-adapters]` | Safely refresh skills, references, sync read-only `stores:` shared specs, prune orphaned dirs, hooks, and managed blocks |
| `specrule uninstall [--purge-specs]` | Cleanly remove SpecRule adapters & managed blocks while preserving user rules and specs |
| `specrule new <id> [--mode full\|quick] [--no-tasks] [--touch <globs>]` | Scaffold a new change (`quick`: 10-line micro `spec.md`; `full`: `--no-tasks` & `--touch` write-set collision guard; auto-injects local & external `stores:` invariants) |
| `specrule worktree <create\|list\|status\|merge\|remove> [id]` | First-class Git worktree orchestration (`--slice` multi-slice support, `--touch` out-of-bounds detection, safe pre-checked merge & `--clean`) |
| `specrule finish <id> [--notes "..."] [--trust]` | **1-step closure**: verify + auto-review (`SECOND_PASS: skipped`) + archive on clean `quick`/`light`/`standard`; stops at first gap or `strict` probe gate |
| `specrule abandon <id> [--reason "..."]` | Move stale or timed-out active changes to `changes/abandoned/` so they never block new tasks |
| `specrule context [paths...] [--json]` | Active living-spec radar: surface matched invariants, bound `contractTests`, and recent decisions (`<=80` lines) |
| `specrule mode <id> full` | One-way upgrade an active `quick` change to `full` mode |
| `specrule list [--archived\|--specs\|--json]` | List active/archived changes and living specs |
| `specrule status [id] [--banner] [--json]` | Show stage progress bar & gate status |
| `specrule phase [id] [--brief] [--json]` | Output a compact `<=12`-line phase card |
| `specrule validate [id] [--all] [--strict]` | O(N) validate delta specs, negative/boundary scenarios, conflicts, and competing dirs |
| `specrule verify <id> [--red] [--close] [--refresh-review] [--trust]` | Mechanically verify TDD `--red`→GREEN assertion streams, `[Sn]` traceability, Diff-to-Test X-Ray, living contract tests, and `.review-brief.md` |
| `specrule probe <id> [--promote] [--cmd "..."] [--trust]` | CLI-owned isolated adversarial probe runner (Python `unittest` fallback, Rust zero-config mount, C#/Java/C++ contained `probeTargetDir` + trust gate, `--promote`) |
| `specrule review <id> [--plan] [--brief] [--adjudicate-probe spec-gap] --stage1 ... --stage2 ...` | Risk-tiered review (hard/soft `STRICT` + purity escape; `strict` hard-enforces `specrule probe` receipt & explicit adjudication) |
| `specrule diff <id> [--json]` | Preview colored line-level Unified Diff of Delta Specs merged against living specs |
| `specrule sync <id> [--dry-run]` | Idempotently sync stable Delta Specs into `specrule/specs/` and update `spec-index.json` |
| `specrule archive <id> [--dry-run] [--skip-specs]` | Atomically merge Delta Specs, update `spec-index.json`, clean `.probes/`, auto-validate `--all`, and archive |
| `specrule view [--html [file]] [--json]` | Render terminal progress dashboard or export an offline single-file HTML overview |
| `specrule handoff [id] [--temp\|--json]` | Strictly read-only cross-session handoff snapshot (stdout or OS temp dir, zero repo footprint, includes `specHash`, staleness & invariants) |
| `specrule git-guard <install\|uninstall\|status> [--husky]` | Opt-in cross-host L1 Git `pre-commit` guard blocking `.probes/`, conflicting plan dirs & `.stores/` (skips Husky safely by default; `--husky` opts in non-destructively) |
| `specrule mcp [--root <dir>] [--read-only] [--print-config <target>]` | Zero-dependency local `stdio` MCP server (5 read-only + 3 governed write tools, dual framing, worktree-safe `cwd` anchor & 8-host config snippets) |
| `specrule doctor [--json]` | Diagnose runtime, SHA-256 skill sync integrity, orphan dirs, conflicts, and spec validity |
| `specrule tools [--json]` | List all 24 supported AI tools with `verified`/`community` maturity, detection & config status |
| `specrule migrate-openspec [--dry-run]` | Compatibility importer: non-destructively import an existing `openspec/` directory into `specrule/` |

---

## Design Boundaries & Scope

To remain zero-native/zero-WASM and fast to install, SpecRule explicitly defines the following engineering boundaries:

- **Zero-dependency lexical/regex guardrails ≠ AST/control-flow security auditor**: `red-receipt` and `spec-guardrails` are designed as deterministic drift and shortcut guards for AI coding agents — not compiler-grade AST static analysis or mutation testing. Custom domain assertion helpers can be registered via `verification.extraAssertionPatterns`.
- **Multi-module compiled builds use `manual-cmd` by design**: Single-module repos (JS/TS, Python, Go, Rust, single-test `.csproj`, single-module Maven/Gradle) work out of the box; multi-module Maven/Gradle, multi-project `.sln`/Unity solutions, and C/C++ (`CMakeLists.txt`) fail closed to explicit `manual-cmd` configuration (assisted by copy-paste YAML snippets from `specrule doctor`).
- **Fail-closed contract test conservation**: Consolidating tests into genuine parameterized constructs (`it.each`, `@pytest.mark.parametrize`, `[Theory]`, `@ParameterizedTest`) is allowed automatically; non-parameterized consolidation that lowers static test counts intentionally triggers `CONTRACT_TEST_SHRINK` until authorized via `specrule-migrate-contract` or `specrule-retire-contract` in the delta spec.
- **Cross-host enforcement tiers (L0 / L1 / L2 + MCP)**: `claude` and `antigravity` ship L2 native lifecycle hooks; all 24 adapters can also connect directly through `specrule mcp` for structured living-spec radar and deterministic gate execution. The opt-in L1 `specrule git-guard install` pre-commit guard protects standard `.git/hooks/pre-commit` repos, skips **Husky** safely by default, and supports opt-in `--husky` non-destructive chaining.

---

## Native Plugin Installation

The repository root itself ships ready-to-install plugin manifests:
- **Claude Code**: `.claude-plugin/plugin.json` + `.claude-plugin/marketplace.json` + `skills/` + `hooks/hooks.json`
- **Antigravity**: `plugin.json` + `skills/` + `hooks.json` + `rules/AGENTS.md`

---

## License & Notices

Created and maintained by [GodKillerIsVery666](https://github.com/GodKillerIsVery666). Licensed under the [MIT License](./LICENSE). See [NOTICE](./NOTICE) for notices.
