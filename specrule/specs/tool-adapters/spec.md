# tool-adapters Specification

Cross-platform multi-agent installation, single-source protocol distribution, managed instruction and `.gitignore` blocks, maturity badges, and non-destructive uninstallation across 24 AI coding tools.

## Requirements

### Requirement: Non-Destructive Managed Instruction and Gitignore Blocks
SpecRule SHALL update `AGENTS.md`, `CLAUDE.md`, `GEMINI.md`, and `.github/copilot-instructions.md` exclusively inside `<!-- SPECRULE:START -->` and `<!-- SPECRULE:END -->` markers, and when `--gitignore-adapters` is enabled SHALL manage mirrored adapter ignore rules inside `# SPECRULE:ADAPTERS:START` and `# SPECRULE:ADAPTERS:END` markers in `.gitignore`.

#### Scenario: Updating existing instruction and gitignore files
- **GIVEN** a repository with custom team rules in `AGENTS.md` and custom patterns in `.gitignore`
- **WHEN** `specrule init --gitignore-adapters` or `specrule update` runs
- **THEN** all custom user text outside managed markers remains byte-for-byte preserved while mirrored tool adapters are listed in the managed `.gitignore` block

### Requirement: Single-Source Protocol and Skill References Sync
SpecRule SHALL generate `specrule/protocol.json` from a single protocol renderer for zero-dependency hooks and recursively sync skill `references/` subagent prompt templates across `.agents/skills/` and every configured tool directory.

#### Scenario: Syncing skills with subagent prompt templates and protocol manifest
- **GIVEN** a workspace configured with `claude` and `antigravity`
- **WHEN** `specrule init` runs
- **THEN** `specrule/protocol.json` and `references/*-prompt.md` files are synced cleanly, and `guardMode: off` skips registering `PreToolUse` hooks

### Requirement: Honest Adapter Maturity Classification
Every registered tool adapter SHALL declare its verification maturity (`verified` vs `community`), surfaced in `specrule tools` and `specrule tools --json`.

#### Scenario: Listing tool maturity badges
- **GIVEN** the 24 registered adapters in `TOOL_ADAPTERS`
- **WHEN** `specrule tools --json` runs
- **THEN** each tool reports an explicit `maturity` field distinguishing directly verified hosts from community convention adapters

### Requirement: Clean Non-Destructive Uninstallation
`specrule uninstall` SHALL remove synced skills, references, commands, hooks, rule files, and managed instruction/`.gitignore` blocks while keeping user rules and `specrule/` business specifications intact unless `--purge-specs` is explicitly specified.

#### Scenario: Uninstalling without purging specs
- **GIVEN** a repository initialized with SpecRule (`--gitignore-adapters`) and containing custom user rules and specs
- **WHEN** `specrule uninstall` executes without `--purge-specs`
- **THEN** all SpecRule adapters and managed blocks (including `.gitignore`) are removed while custom user text and `specrule/specs/` remain intact

### Requirement: Personal Zero-Footprint Local Stealth Mode (`--local`)
SpecRule SHALL support an opt-in `--local` mode on `specrule init` and `specrule update` (persisted as `workflow.localOnly: true` in `specrule/config.yaml`) that writes all generated SpecRule paths (`specrule/`, `.agents/skills/specrule-*/`, tool skill/command/rule/hook paths, and untracked instruction files) into a managed `# SPECRULE:LOCAL:START ... # SPECRULE:LOCAL:END` block inside Git's private `info/exclude` file (resolved via `git rev-parse --git-path info/exclude`) WITHOUT touching `.gitignore`. In `--local` mode, SpecRule MUST NEVER modify any file already tracked by Git (such as team-committed `AGENTS.md`, `CLAUDE.md`, `.claude/settings.json`, or rule files): for Claude Code it SHALL route local hooks to `.claude/settings.local.json` and route tracked `CLAUDE.md` instructions to `CLAUDE.local.md` (both excluded via `info/exclude`), while skipping other Git-tracked instruction/rule files with a clear warning. `specrule doctor` SHALL recognize `--local` tracked-file skips without false out-of-sync warnings, and `specrule uninstall` SHALL remove the managed `info/exclude` block, `CLAUDE.local.md`, and `.claude/settings.local.json` hooks non-destructively.

#### Scenario [L1]: Fresh Git repository stays 100% clean under `specrule init --local`
- **GIVEN** a clean Git repository with an existing committed `.gitignore`
- **WHEN** `specrule init --yes --local --tools claude,codex,antigravity,dsh,pi --lang zh-CN` executes
- **THEN** `git status --porcelain` is completely empty, `.gitignore` is byte-for-byte unchanged, `.git/info/exclude` contains the managed `# SPECRULE:LOCAL:START` block covering `specrule/` and adapters, and Claude hooks live in `.claude/settings.local.json`

#### Scenario [L2]: Pre-existing Git-tracked `AGENTS.md`, `CLAUDE.md`, and `.claude/settings.json` are NEVER dirtied in `--local` mode
- **GIVEN** a Git repository where `AGENTS.md`, `CLAUDE.md`, and `.claude/settings.json` are already committed and tracked
- **WHEN** `specrule init --yes --local --tools claude,codex,universal --lang zh-CN` runs
- **THEN** `AGENTS.md`, `CLAUDE.md`, and `.claude/settings.json` remain byte-for-byte unmodified (`git status --porcelain` is empty), Claude instructions are written to excluded `CLAUDE.local.md`, Claude hooks are written to excluded `.claude/settings.local.json`, and a clear warning explains that Git-tracked `AGENTS.md` was preserved untouched

#### Scenario [L3]: `specrule update` preserves `localOnly` and `specrule doctor` reports healthy status without false warnings
- **GIVEN** a repository initialized with `--local` (including Git-tracked `AGENTS.md` and `CLAUDE.md`)
- **WHEN** `specrule update` and `specrule doctor --json` run
- **THEN** `specrule update` keeps `workflow.localOnly: true` and zero dirty files in `git status`, and `specrule doctor` reports all configured adapters and local stealth exclude status as `ok`

#### Scenario [L4]: `specrule uninstall` cleans `.git/info/exclude`, `CLAUDE.local.md`, and `.claude/settings.local.json` without losing user entries
- **GIVEN** a `--local` repository whose `.git/info/exclude` also contains a custom user pattern (`my-secret.tmp`)
- **WHEN** `specrule uninstall --purge-specs` executes
- **THEN** the `# SPECRULE:LOCAL:START ... END` block, `CLAUDE.local.md`, `.claude/settings.local.json` hooks, skills, and `specrule/` are cleanly removed while `my-secret.tmp` in `.git/info/exclude` and all team-committed files remain intact

#### Scenario [L5]: Non-Git repository running `--local` fails gracefully with a warning instead of crashing
- **GIVEN** a plain directory without `.git`
- **WHEN** `specrule init --yes --local --tools claude,universal` executes
- **THEN** initialization succeeds without throwing an unhandled error and emits a clear warning that `.git/info/exclude` was skipped because no Git repository was detected

### Invariant: `--local` 隐身模式严禁修改 `.gitignore` 或任何已被 Git 跟踪的文件；默认团队模式（`localOnly: false`）的全部行为必须与改动前完全一致、零回归。

### Requirement: Active Agent Environment Detection and On-Demand Canonical Skills Generation
`specrule init` (when `--tools` is omitted) SHALL detect the active AI coding agent from runtime environment variables (`detectActiveAgentTools`) merged with existing workspace tool markers (`detectToolsInWorkspace`) instead of hardcoding `claude,codex,antigravity`. When neither runtime environment nor workspace markers match any tool, `specrule init` SHALL fall back strictly to `universal` (`AGENTS.md` + `.agents/skills/`). Furthermore, `installToolAdapters` SHALL generate `.agents/skills/` ONLY when at least one selected tool relies on `.agents/skills/` (`skillsDir === null`) or `--symlink` is enabled; tools with dedicated skill directories (such as `claude`, `cursor`, `dsh`, `pi`) installed alone MUST NOT create a duplicate `.agents/skills/` folder, and `specrule doctor` SHALL skip the `.agents/skills/` check when no configured tool requires it.

#### Scenario [E1]: Running `specrule init --yes` inside Claude Code environment generates ONLY Claude artifacts
- **GIVEN** a clean workspace with runtime env `CLAUDECODE=1` and no other agent markers
- **WHEN** `specrule init --yes --lang zh-CN` executes without `--tools`
- **THEN** `specrule/config.yaml` configures `tools: [claude]`, `.claude/` and `CLAUDE.md` are created, and neither `.agents/` nor `AGENTS.md` is created

#### Scenario [E2]: Running `specrule init --yes` in a workspace with `.dsh` or `.cursor` generates ONLY that tool without forcing flagship trio
- **GIVEN** a clean workspace containing `.dsh/` (or `.cursor/`) and no active runtime env overrides
- **WHEN** `specrule init --yes` executes without `--tools`
- **THEN** only `dsh` (`.dsh/skills/` + `AGENTS.md`) or `cursor` (`.cursor/` only) is configured and generated — ZERO `.claude/`, ZERO `CLAUDE.md`, ZERO `.agents/plugins/` or duplicate `.agents/skills/`

#### Scenario [E3]: Running `specrule init --yes` in a blank workspace from a plain terminal falls back cleanly to `universal`
- **GIVEN** a clean empty workspace with no active agent runtime env vars and no tool directories
- **WHEN** `specrule init --yes` executes without `--tools`
- **THEN** `specrule/config.yaml` configures `tools: [universal]`, generating only `AGENTS.md`, `.agents/skills/`, and `specrule/` with zero vendor-specific folders (`.claude/`, `.cursor/`, `.agents/plugins/`)

#### Scenario [E4]: Single-tool dedicated-skills setup passes `specrule doctor` cleanly without `.agents/skills/`
- **GIVEN** a workspace initialized with `--tools claude` (or `--tools cursor` or `--tools dsh`)
- **WHEN** `specrule doctor --json` runs
- **THEN** `.agents/skills/` does not exist on disk and `specrule doctor` reports all checks as `ok` with zero warnings about missing `.agents/skills`

#### Scenario [E5]: Explicit `--tools` presets (`flagship`, `claude,codex`, `--symlink`) preserve full backward compatibility
- **GIVEN** a workspace where the user explicitly passes `--tools flagship` or `--tools claude,codex` or `--symlink`
- **WHEN** `specrule init --yes` executes
- **THEN** all explicitly requested tools are installed and `.agents/skills/` IS generated whenever any selected tool has `skillsDir === null` or `--symlink` is enabled

### Invariant: 自动环境探测严禁为未检测且未请求的 AI 厂商创建隐藏目录；显式传入 `--tools` 预设及 `--local` 模式的全部既有契约必须 100% 保持兼容。
