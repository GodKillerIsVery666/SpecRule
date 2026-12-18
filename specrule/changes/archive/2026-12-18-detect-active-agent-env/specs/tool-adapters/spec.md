## ADDED Requirements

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
