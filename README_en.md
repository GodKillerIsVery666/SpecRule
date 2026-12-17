# SpecRule

[简体中文](./README.md) | **English**

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](./LICENSE)
[![Node.js >= 20](https://img.shields.io/badge/Node.js-%3E%3D20-339933.svg)](https://nodejs.org)

> **In one sentence**: SpecRule is an open-source **Spec-Driven Governance & Engineering Discipline framework** for AI coding agents that fuses OpenSpec's durable living specs with Superpowers' strict TDD, root-cause debugging, deterministic verification proofs, and independent two-stage review into one zero-conflict workflow across 22 AI coding tools.

**Spec-Driven Governance ([OpenSpec](https://github.com/Fission-AI/OpenSpec)) × Disciplined Agentic Execution ([Superpowers](https://github.com/obra/superpowers))** — fused into **one unified, zero-conflict open-source framework** for AI coding agents.

---

## Why SpecRule?

Using **OpenSpec** and **Superpowers** independently leaves a gap — and stacking them naively creates duplicate plan directories (`docs/plans/` vs `openspec/changes/`), overlapping workflows, and doubled token overhead.

| Layer | OpenSpec Only | Superpowers Only | **SpecRule (Unified)** |
| :--- | :---: | :---: | :---: |
| **Durable Living Specs & Brownfield Delta Specs** | Yes | No | **Yes** (`specrule/specs/` + idempotent delta merger + `specrule diff` + `specrule sync`) |
| **Socratic Brainstorming & Trade-off Exploration** | Partial | Yes | **Yes** (`specrule-explore`) |
| **Bite-Sized Micro-Task Planning** | Partial | Yes | **Yes** (`specrule-propose` → single `tasks.md`) |
| **Strict TDD & Systematic Root-Cause Debugging** | No | Yes | **Yes** (`specrule-tdd`, `specrule-debug`) |
| **Deterministic Verification Evidence & Independent Two-Stage Review** | Spec check only | Prompt-only | **Yes** (`specrule verify` content-tree fingerprint + `specrule review` blind subagent templates) |
| **Quick Mode for Small Fixes (Anti-Bloat)** | Heavy | Heavy | **Yes** (`--mode quick` vs `--mode full`) |
| **Native Chinese Docs + Chat-UI Auto Flow Prompting** | Partial | English only | **Yes** (English commands & logic core + user-language docs + `status --banner`) |
| **Clean Non-Destructive Uninstall** | Partial | Manual | **Yes** (`specrule uninstall` preserves user rules & business specs, optional `--gitignore-adapters`) |

---

## Unified 6-Stage Workflow

```text
1. Explore / Brainstorm   (/sr:explore)  → Inspect living specs, ask focused questions, compare 2-3 options
2. Propose & Plan         (/sr:propose)  → Create specrule/changes/<id>/ (proposal, delta specs, design, tasks) + validate + diff
3. Isolate (Optional)     (worktree)     → Dedicated git worktree + green baseline check
4. Execute with TDD       (/sr:execute)  → Bite-sized tasks, strict RED-GREEN-REFACTOR, systematic debugging
5. Verify & Review        (specrule verify → Content-tree fingerprinted command proofs + Stage 1 Spec Compliance & Stage 2 Quality
                           /sr:review)
6. Archive & Finish       (specrule diff   → Preview Unified Diff, idempotently/atomically merge into specrule/specs/, archive & finish branch
                           specrule archive)
```

### Single Source of Truth Layout

```text
specrule/
├── config.yaml                  # Language protocol, default mode (full|quick), guard mode, tools, verification commands
├── project.md                   # Shared project architecture, conventions, and verification commands
├── specs/                       # Durable Living Specs (system source of truth)
│   └── <capability>/spec.md
└── changes/                     # Active work (protected by PreToolUse guard + archive audit against competing dirs)
    ├── <change-id>/
    │   ├── .specrule.yaml       # Change metadata, mode, authoritative fingerprint & review record
    │   ├── proposal.md          # Why, In/Out Scope, Impact, Success Criteria
    │   ├── design.md            # Brainstorm trade-offs & architecture (full mode)
    │   ├── specs/<cap>/spec.md  # Delta Specs: ADDED / MODIFIED / REMOVED / RENAMED (full mode)
    │   ├── tasks.md             # Bite-sized (2-5 min) TDD-ready checklist
    │   └── evidence.md          # Timestamped command proofs (via `specrule verify`) & two-stage review log
    └── archive/                 # Completed changes archived as YYYY-MM-DD-<change-id>/
```

See complete worked examples in [`examples/add-jwt-refresh-en/`](./examples/add-jwt-refresh-en/) and [`examples/add-jwt-refresh-zh/`](./examples/add-jwt-refresh-zh/).

---

## Supported AI Coding Tools (22 Native Adapters)

SpecRule uses `.agents/skills/specrule-*/SKILL.md` as the universal canonical store and syncs tool-specific skills, subagent `references/` templates, `/sr:*` slash commands, cross-platform hooks, native plugins, and safe `<!-- SPECRULE:START/END -->` managed instruction blocks.

### Tier 1 — Flagship Priority
- **Claude Code** (`claude`): `.claude/skills/`, `/sr:*` slash commands (`.claude/commands/sr/`), cross-platform `SessionStart` + `PreToolUse` hooks (`.claude/hooks/` + safe `.claude/settings.json` merge), `CLAUDE.md`, plus native `.claude-plugin/plugin.json` & `marketplace.json`
- **OpenAI Codex CLI** (`codex`): `.agents/skills/` + `AGENTS.md`
- **Antigravity** (`antigravity`): `.agents/skills/` + native `.agents/plugins/specrule/` (`plugin.json`, `hooks.json`, `rules/AGENTS.md`) + `AGENTS.md`

### Tier 2 — Global Mainstream
- **OpenCode** (`opencode`), **Devin** (`devin`, tuned for `<16 KiB` `AGENTS.md` budget), **GitHub Copilot** (`copilot`), **Cursor** (`cursor`, `.cursor/rules/specrule.mdc` + `.cursor/commands/`), **Windsurf** (`windsurf`, rules + workflows), **Gemini CLI** (`gemini`), **Cline** (`cline`), **Roo Code** (`roo`), **Amp** (`amp`)

### Tier 3 — ZCode & Chinese AI Coding Agents
- **ZCode / Z.ai** (`zcode`), **Trae** (`trae`, skills + commands + rules), **Qoder** (`qoder`, skills + commands + rules), **CodeBuddy** (`codebuddy`), **Qwen Code** (`qwen`), **Kimi Code CLI** (`kimi`), **Tongyi Lingma** (`lingma`), **Baidu Comate** (`comate`), **iFlow CLI** (`iflow`), plus **Universal** (`universal`)

---

## Dual-Layer Language Protocol (Chinese + Highest Instruction Fidelity)

Configure `language: zh-CN` (or `en` / `auto`) in `specrule/config.yaml`:
- **English Commands & Logic Core**: All CLI/slash commands and 10 skills keep crisp, unambiguous English procedural rules (`IRON LAW`, `HARD GATE`, `RED → GREEN → REFACTOR`) for maximum compliance across Claude, GPT/Codex, Gemini, DeepSeek, Qwen, GLM, and Kimi models.
- **User-Language Docs & Chat Flow Prompting**: Agents converse and author `proposal.md`, `design.md`, `specs/`, `tasks.md`, and `evidence.md` in your configured language (e.g., Simplified Chinese), automatically appending the 3-line `specrule status <id> --banner` progress prompt at phase boundaries, while `specrule validate`, `specrule diff`, and `specrule archive` parse both English and Chinese spec headings seamlessly.

---

## Quick Start

> Requirements: **Node.js >= 20.0.0**. Install directly from GitHub Release tarballs or via GitHub URLs — no separate npm registry dependency required.

```bash
# Option 1 (Recommended, prebuilt & instant): Install latest GitHub Release tarball
npm install -g https://github.com/GodKillerIsVery666/SpecRule/releases/latest/download/specrule.tgz

# Option 2 (Zero-install via npx or direct GitHub install with automatic `prepare` build)
npx github:GodKillerIsVery666/SpecRule init
# or install globally:
npm install -g github:GodKillerIsVery666/SpecRule

# Non-interactive: Flagship trio + ZCode + Trae in Chinese (with managed .gitignore adapter entries)
specrule init --yes --tools flagship,zcode,trae --lang zh-CN --gitignore-adapters

# Non-interactive: All 22 supported tools
specrule init --yes --tools all
```

### Core CLI Commands (`specrule` or shorthand `sr`)

| Command | Description |
| :--- | :--- |
| `specrule init [--gitignore-adapters]` | Initialize `specrule/`, auto-detect verification commands, sync tools (optionally ignoring mirrored adapters) |
| `specrule update [--gitignore-adapters]` | Safely refresh skills, references, prune orphan `specrule-*` dirs, hooks, and managed blocks |
| `specrule uninstall [--purge-specs]` | Cleanly remove SpecRule adapters & managed blocks while preserving user rules and specs |
| `specrule new <id> [--mode full\|quick]` | Scaffold a new change (`quick` creates `.specrule.yaml` + 10-line micro `spec.md`; auto-injects top living invariants) |
| `specrule context [paths...] [--json]` | Active living-spec radar: surface matched invariants, bound `contractTests`, and recent decisions (`<=80` lines) |
| `specrule mode <id> full` | One-way upgrade an active `quick` change to `full` mode (scaffolds proposal, tasks & delta spec) |
| `specrule list [--archived\|--specs\|--json]` | List active/archived changes and living specs |
| `specrule status [id] [--banner] [--json]` | Show 6-stage flow bar & gate status (`new`/`verify`/`review`/`archive` now inline the 3-line banner) |
| `specrule phase [id] [--brief] [--json]` | Output a compact `<=12`-line phase card (batch files, iron laws, next commands) |
| `specrule validate [id] [--all] [--strict]` | O(N) validate delta specs, negative/boundary scenarios, custom artifacts, conflicts, and competing dirs |
| `specrule verify <id> [--red] [--close --notes "..."] [--refresh-review] [--trust]` | Mechanically verify TDD `--red`→GREEN receipts, `[Sn]` scenario traceability, Diff-to-Test X-Ray, living contract tests, and 1-step `quick --close` |
| `specrule probe <id> [--promote] [--cmd "..."]` | CLI-owned isolated adversarial probe runner (bans `tests/` imports, anti-empty check, tamper-evident receipt, `--promote` into `tests/`) |
| `specrule review <id> [--plan] [--brief] [--defer <item>] --stage1 ... --stage2 ...` | Risk-tiered review (`standard` in-session `SECOND-PASS`; `strict` hard-enforces fresh `specrule probe` receipt via `PROBE_EVIDENCE_REQUIRED`) |
| `specrule diff <id> [--json]` | Preview colored line-level Unified Diff of Delta Specs merged against living specs |
| `specrule sync <id> [--dry-run]` | Idempotently sync stable Delta Specs into `specrule/specs/` and update `spec-index.json` |
| `specrule archive <id> [--dry-run] [--skip-specs]` | Atomically merge Delta Specs, update `spec-index.json`, clean `.probes/`, auto-validate `--all`, and archive |
| `specrule view [--html [file]] [--json]` | Render terminal progress dashboard or export an offline single-file HTML overview |
| `specrule doctor [--json]` | Diagnose runtime, SHA-256 skill sync integrity, orphan dirs, conflicts, and spec validity |
| `specrule tools [--json]` | List all 22 supported AI tools with `verified`/`community` maturity, detection & config status |
| `specrule migrate-openspec [--dry-run]` | Non-destructively import an existing `openspec/` repository into `specrule/` |

---

## Native Plugin Installation

The repository root itself ships ready-to-install plugin manifests:
- **Claude Code**: `.claude-plugin/plugin.json` + `.claude-plugin/marketplace.json` + `skills/` + `hooks/hooks.json`
- **Antigravity**: `plugin.json` + `skills/` + `hooks.json` + `rules/AGENTS.md`

---

## Credits & License

Created by [GodKillerIsVery666](https://github.com/GodKillerIsVery666). Inspired by [Fission-AI/OpenSpec](https://github.com/Fission-AI/OpenSpec) (MIT) and [obra/superpowers](https://github.com/obra/superpowers) (MIT). See [NOTICE](./NOTICE) for full attributions.

Licensed under the [MIT License](./LICENSE).
