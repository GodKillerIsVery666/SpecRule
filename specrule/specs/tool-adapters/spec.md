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

### Requirement: Adapter Fail-Closed Configuration, Local Stealth Hardening, and Clean Tool Switching
`specrule init`, `specrule update`, and `specrule uninstall` SHALL fail closed on malformed `specrule/config.yaml` and invalid explicit `--tools` lists without overwriting or deleting existing user files. In `--local` mode, all adapter installation and uninstallation targets (skills, commands, hooks, Antigravity plugin, and `specrule/config.yaml`) SHALL enforce Git-tracked file protection, support Monorepo subdirectory `--show-prefix` exclusion, and cleanly exit local stealth mode via `--no-local` / `--no-gitignore-adapters`. Switching away from shared `.agents/skills/` tools SHALL prune orphaned `specrule-*` directories while preserving user skills, and `antigravity` detection SHALL NOT overlap Gemini CLI workspace markers.

#### Scenario [H1]: 损坏的 `specrule/config.yaml` 在 `init` / `update` / `uninstall` 中必须中止报错而非静默重置
- **GIVEN** 工作区存在语法损坏的 `specrule/config.yaml`
- **WHEN** 执行 `specrule init --yes`、`specrule update` 或 `specrule uninstall`
- **THEN** 命令返回非零退出码并报告 YAML 解析错误，原 `specrule/config.yaml` 字节内容与已跟踪文件均原封不动

#### Scenario [H2]: `--local` 模式对已 Git 跟踪的 skills / commands / hooks / Antigravity 插件与 `config.yaml` 严格零写删
- **GIVEN** Git 仓库已提交并跟踪了 `.claude/skills/specrule-using/SKILL.md`、`.claude/hooks/specrule-session-start.mjs` 或 `specrule/config.yaml`
- **WHEN** 在团队已跟踪 `specrule/config.yaml` 时运行 `specrule init --yes --local` 或 `specrule update --local`，或在已跟踪适配器文件的仓库中运行 `--local` 安装与 `uninstall`
- **THEN** 团队已跟踪 `specrule/config.yaml` 时直接报错中止不覆写；其他已跟踪适配器路径在安装与卸载时均被跳过并告警，原跟踪文件内容字节不变

#### Scenario [H3]: 从共享技能工具切换到单工具后自动裁剪孤立 `.agents/skills/specrule-*` 并消除 `doctor` 死循环
- **GIVEN** 工作区先执行 `specrule init --yes --tools flagship`（生成 `.agents/skills/specrule-*`），同时存在用户自有技能 `.agents/skills/my-custom-skill/SKILL.md`
- **WHEN** 执行 `specrule update --tools claude` 将配置切换为独立技能目录单工具并运行 `specrule doctor --json`
- **THEN** 孤立的 `.agents/skills/specrule-*` 被自动裁剪，用户自有技能 `.agents/skills/my-custom-skill/SKILL.md` 完好保留，且 `specrule doctor` 全部检查项为 `ok`、零漂移告警

#### Scenario [H4]: 通过 `--no-local` / `--no-gitignore-adapters` 可干净退出隐身模式并清理本地排除块
- **GIVEN** 工作区已启用 `specrule init --yes --local --tools claude`（已写入 `.git/info/exclude` 托管块与 `CLAUDE.local.md`）
- **WHEN** 执行 `specrule update --no-local`
- **THEN** `specrule/config.yaml` 中 `localOnly` 更新为 `false`，`.git/info/exclude` 的 `# SPECRULE:LOCAL:START` 托管块被移除，且纯 SpecRule 托管的 `CLAUDE.local.md` 被清理

#### Scenario [H5]: Monorepo 子目录启用 `--local` 时 `.git/info/exclude` 自动附加仓库前缀保持 `git status` 洁净
- **GIVEN** 位于 Git 仓库子目录 `packages/web` 内的子项目
- **WHEN** 在 `packages/web` 执行 `specrule init --yes --local --tools claude`
- **THEN** 根 `.git/info/exclude` 中写入带 `packages/web/` 前缀的忽略规则，且在仓库根目录执行 `git status --porcelain` 输出为空

#### Scenario [H6]: `antigravity` 不再抢占 `.gemini` / `GEMINI.md` 标记，纯 Gemini CLI 仓库仅安装 `gemini`
- **GIVEN** 仅包含 `.gemini/` 目录或 `GEMINI.md` 的空白工作区且无 `ANTIGRAVITY_*` 环境变量
- **WHEN** 执行 `specrule init --yes`（不传 `--tools`）
- **THEN** 仅配置 `gemini` 适配器，不配置 `antigravity`，也不创建 `.agents/plugins/specrule/` 或 `AGENTS.md`

#### Scenario [H7]: `.claude/settings.json` 内容为 `null` 或数组 `[]` 时安全告警跳过而非崩溃或静默丢数据
- **GIVEN** 工作区存在内容为 `null` 或 `[]` 的 `.claude/settings.json`
- **WHEN** 执行 `specrule init --yes --tools claude` 或 `specrule update`
- **THEN** 命令不抛出异常且正常完成，输出非对象告警并保持原 `.claude/settings.json` 内容不变

#### Scenario [H8]: 显式传入全部拼错的 `--tools` 时中止报错并保护原 `config.tools` 不被覆盖，同时 CLI 帮助准确显示 24 工具
- **GIVEN** 工作区已配置 `tools: [claude]`
- **WHEN** 执行 `specrule update --tools nonexistent-agent`（或 `specrule init --yes --tools nonexistent-agent`）以及 `specrule --help`
- **THEN** 全非法 `--tools` 返回非零退出码并保留原 `config.tools` 不变，且 `specrule --help` 正确显示支持 24 个工具（`pi`/`dsh`/`zcode` 描述不再冗余声明 `.agents/skills`）

### Requirement: Grouped Core CLI Help, Anti-Anchoring Skill Guidance, Automated Changelog Release Notes, and Honest Support Matrix
`specrule --help` SHALL visually highlight the 5 core daily commands (`init`, `new`, `verify`, `finish`, `doctor`) separately from advanced/maintenance commands while retaining 100% backward compatibility for all 22 subcommands. Bundled skills SHALL explicitly state that `[S1]`/`[S2]` is only a minimum floor rather than a 2-scenario ceiling. `CHANGELOG.md` SHALL document all releases through `v0.5.9`, `.github/workflows/release.yml` SHALL automatically extract matching release notes from `CHANGELOG.md`, and `README.md` / `README_en.md` SHALL publish honest language and adapter verification matrices.

#### Scenario [L6]: `specrule --help` 分组展示 5 核心日常命令，且技能模板解除最小两场景锚定
- **GIVEN** 编译后的 SpecRule CLI 与内置技能模板
- **WHEN** 执行 `specrule --help` 并检查 `skills/specrule-using/SKILL.md` 与 `skills/specrule-propose/SKILL.md`
- **THEN** `--help` 输出包含核心 5 命令分组（`init`/`new`/`verify`/`finish`/`doctor`）及完整 22 个兼容子命令，技能文案明确强调按真实行为充分拆解场景与边界断言、禁止仅为满足 2 场景而缩减覆盖面

#### Scenario [L7]: `CHANGELOG.md` 补全 `v0.5.2`–`v0.5.9` 全部版本说明，且提取脚本可准确截取任意版本正文供 Release 使用
- **GIVEN** 更新后的 `CHANGELOG.md` 与版本提取工具函数/脚本
- **WHEN** 按版本号提取 `0.5.8` 与 `0.5.9` 更新说明（以及请求不存在版本 `9.9.9` 的负向边界）
- **THEN** 有效版本返回对应非空 Markdown 正文供 `.github/workflows/release.yml` 作为 GitHub Release body，不存在版本干净返回空结果不崩溃

#### Scenario [L8]: 中英文 README 如实披露语言支持分级矩阵、4 实测 / 20 社区适配器状态与最新 `--no-local` / 按需 `.agents/skills` 行为
- **GIVEN** 仓库根目录的 `README.md` 与 `README_en.md`
- **WHEN** 检查两份文档的核心能力与支持矩阵章节
- **THEN** 均包含 8 语言 + 全语言 `@spec Sn` 支持矩阵、4 个实测主力与 20 个社区适配器诚实分级以及 `--no-local` 说明

### Requirement: Read-Only Multi-Repository Shared Spec Stores and Host-Agnostic Parallel Subagent Skills
SpecRule SHALL support optional read-only `stores:` entries in `specrule/config.yaml` (local directory paths or read-only shallow-cloned Git repos reusing host Git credentials) without adding store-specific top-level CLI commands (reusing `specrule update`, `specrule context`, and `specrule doctor`). Store snapshots SHALL live exclusively under `specrule/.stores/<name>/` (excluded from workspace fingerprints and Git tracking) with SHA locks in `specrule/stores.lock`. Synced external `Invariant`s SHALL be injected under the `store:<name>/` namespace across `spec-index.json`, `specrule context`, `specrule new`, and verification briefs. Pull failures on `specrule update` without cache SHALL fail closed, while local consumption (`context`/`verify`/`finish`) SHALL degrade with warnings unless `workflow.storesOnMissing: error`. Bundled `specrule-worktree` and `specrule-execute` skills SHALL codify the host-agnostic parallel subagent decomposition protocol, Core Workflow (Daily 5) and 10 bundled skill directories SHALL remain unchanged, and total CLI subcommands SHALL NOT exceed 25 (including `handoff` and `git-guard`).

#### Scenario [S6]: 总 CLI 子命令数严守 ≤25 上限（核心 5 命令与 10 个技能目录不变）
- **WHEN** 检查编译后的 `createProgram().commands` 数量、技能目录数与 `specrule --help` 分组
- **THEN** 顶级子命令总数 `<= 25`（新增仅限 `handoff` 与 `git-guard`），核心 5 命令分组与 10 个技能目录严格不变

### Requirement: `trae` GUI IDE 适配器 Level-2 真机取证与 `verified` 晋升
- 在 `docs/verification/adapter-verification-v090.md` 完整记录 `Trae CN 3.4.18`（`win32-x64`，SpecRule `v0.10.0` `53bcbd0`）Level-1 与 Level-2 真机实测证据（含 `--verify` 23/23 文件 SHA-256 完好、`.trae/rules/user-custom.md` 字节级未改、真实 GUI 会话自动加载 `.trae/rules/specrule.md` 与 `.trae/skills/*` 完成 `quota-overdraw-redgreen` 强 RED 凭证录制与归档）后，将 `src/adapters/registry.ts` 中 `trae` 升级为 `maturity: 'verified'`。
- 全库 24 个适配器必须精确呈现 **6 个 `verified` 核心适配器**（`claude`、`codex`、`antigravity`、`gemini`、`trae`、`universal`）+ **18 个 `community` 实验性适配器**（`cursor`、`windsurf`、`dsh` 等在未取得 Level-2 实机证据前严禁虚标升级）。
- 发版元数据按 `0.10.x` 小版本迭代同步至 `0.10.1`（`package.json`、`.claude-plugin/plugin.json`、`.claude-plugin/marketplace.json`、`CHANGELOG.md`），文档与 `specrule tools --json` 保持完全一致。

#### Scenario: [S1] `trae` 晋升为 `verified` 且未取证 GUI 适配器保持 `community`
- GIVEN `src/adapters/registry.ts` 与 `specrule tools --json`
- WHEN 核查 24 个适配器的 `maturity` 与 `experimental` 字段
- THEN `trae` 为 `maturity: 'verified'`（`experimental: false`），全库共 6 个 `verified` + 18 个 `community`，且 `cursor`/`windsurf`/`dsh` 仍严格保持 `community`

#### Scenario: [S2] Level-2 真机证据、文档计数与 `v0.10.1` 版本元数据一致锁定
- GIVEN `docs/verification/adapter-verification-v090.md`、`README.md`、`README_en.md`、`ARCHITECTURE.md`、`CHANGELOG.md`、`package.json` 与 `.claude-plugin/*.json`
- WHEN 核验 Level-2 实机取证记录、6/18 适配器计数与 `0.10.1` 版本锁
- THEN 全部版本号为 `0.10.1`，证据日志含 `Trae CN 3.4.18` Level-2 完整取证（`quota-overdraw-redgreen` / `strong` RED / `23/23` SHA-256），且中英文 README 与 ARCHITECTURE 均准确反映 `6 verified + 18 community`

### Requirement: PreToolUse 守卫兼容 DSH 小写工具名并放行只读工具调用
`hooks/pre-tool-guard.mjs` MUST 识别工具名（大小写不敏感），对只读工具（`read`/`read_file`/`read_image`/`view`/`view_file`/`glob`/`grep`/`find`/`ls`/`list_dir` 以及 `str_replace_editor` 且 `command: "view"`）无条件放行，同时对写入/变异工具（`write`/`edit`/`str_replace_editor` 非 `view` 命令/`bash`/`pwsh` 及缺省工具名的传统载荷）继续严格拦截冲突目录与只读存储写入。

#### Scenario [S1]: 只读工具与 str_replace_editor view 放行而写入变异继续拦截
- **WHEN** 在 `guardMode: block` 仓库中分别向 `hooks/pre-tool-guard.mjs` 发送 DSH 只读载荷（`read`、`read_image`、`str_replace_editor` `command: "view"`）与写入载荷（`write`、`edit`、`str_replace_editor` `command: "create"`/`"str_replace"`、`pwsh` 写文件、无 `tool_name` 载荷），目标指向 `docs/plans/` 或 `specrule/.stores/`
- **THEN** 所有只读载荷均以退出码 0 放行且无 `deny`；所有写入/变异载荷均被拒绝（JSON `permissionDecision: "deny"` 或 `--plain` 退出码 2）

### Requirement: ZCode、Qoder 与 DSH 运行时环境自动探测及零入侵默认初始化
`src/adapters/registry.ts` MUST 通过会话级环境变量自动探测 `zcode`、`qoder` 与 `dsh`；默认 `specrule init` MUST 保持零入侵（绝不在工作区强写 `.zcode/hooks` 或 `.dsh/hooks`），且未获真机 Level-2 证据前保持 `community` 状态。

#### Scenario [S2]: 环境变量探测精确命中且默认初始化零工作区钩子入侵
- **WHEN** 分别注入 `ZCODE_SESSION_ID`/`ZCODE_PROJECT_DIR`、`QODER_PRODUCT_ID`/`QODER_PLUGIN_ROOT`、`DSH_PLUGIN_ROOT` 调用 `detectActiveAgentTools`，并对临时仓库执行 `specrule init --tools dsh,zcode,qoder --yes`
- **THEN** 环境变量精确映射至对应适配器且空环境返回空数组；`init` 仅生成技能/命令/规则/托管块，不创建 `.zcode/hooks` 或 `.dsh/hooks`

### Requirement: ZCode 与 Qoder 仓库根目录原生插件清单版本锁死
仓库根目录 MUST 提供符合本机实测官方规范的 `.zcode-plugin/plugin.json` 与 `.qoder-plugin/plugin.json`，版本号与 `package.json` 严格锁死，纳入 `package.json#files` 发布白名单，且仅引用真实存在的技能目录。

#### Scenario [S3]: 根插件清单规范合规、版本与 package.json 一致且纳入打包清单
- **WHEN** 解析 `.zcode-plugin/plugin.json`、`.qoder-plugin/plugin.json` 与 `package.json`
- **THEN** 二者版本号均等于 `package.json#version`，具备官方双语描述字段（`description_i18n` / `descriptionZh`），`skills` 指向真实存在的 `skills/` 目录且不引用不存在的路径或跨宿主 `${CLAUDE_PLUGIN_ROOT}`，`package.json#files` 包含二者目录

### Requirement: 60 秒真机 Level-2 沙箱完整覆盖 DSH、ZCode 与 Qoder
`scripts/prepare-ide-level2-sandbox.mjs` MUST 支持 `--tool dsh`（保护既有 `AGENTS.local.md` 并校验 `.dsh/skills` + `AGENTS.md`）与 `--tool zcode`（保护既有 `.zcode/user-custom.md` 并校验 `.zcode/skills` + `AGENTS.md`），与既有 `--tool qoder` 保持同等防篡改校验强度。

#### Scenario [S4]: DSH 与 ZCode 60 秒沙箱初始化校验通过且能检出用户规则篡改
- **WHEN** 对 `dsh` 与 `zcode` 分别运行 `--tool <id>` 与 `--verify <dir>`，随后人为篡改 `AGENTS.local.md` 或 `.zcode/user-custom.md` 再次运行 `--verify`
- **THEN** 首次 `--verify` 返回退出码 0、`checksumsValid: true`、`userCustomRuleIntact: true`、`doctorExitCode: 0`；篡改用户自定义规则后 `--verify` 返回非零退出码且 `userCustomRuleIntact: false`

### Requirement: Qoder、DSH 与 ZCode 三端 Level-2 真机取证晋升与 v0.11.0 发版同步
在 `docs/verification/adapter-verification-v090.md` 完整记录 **Qoder `0.6.11`**、**DeepSeek Harness (DSH) `0.3.0-rc.4`** 与 **ZCode `4.2.1`** 三端真实 GUI 会话 Level-2 实测闭环证据（含 `--verify` SHA-256 全量完好、受保护用户规则字节级未改、`zeroIntrusionHooksClean: true`、真实 `strong` RED 凭证与归档闭环）后，MUST 将 `src/adapters/registry.ts` 中 `dsh`、`zcode`、`qoder` 晋升为 `maturity: 'verified'`（全库 **9 个 `verified` 核心适配器 + 15 个 `community` 实验性适配器**，其余未获 Level-2 实证客户端如 `cursor`/`windsurf`/`copilot`/`lingma` 严禁虚标），并同步全仓 `0.11.0` 版本元数据、安全支持线（`0.11.x`）与双语文档。

#### Scenario [S1]: 三端晋升为 verified（9 verified + 15 community）且未实测客户端严守 community
- **WHEN** 校验 `src/adapters/registry.ts` 与 `specrule tools --json` 中全部 24 个适配器的 `maturity` 与 `experimental` 字段
- **THEN** 恰好 9 个 `verified`（`claude`、`codex`、`antigravity`、`gemini`、`dsh`、`zcode`、`trae`、`qoder`、`universal`，`experimental: false`）与 15 个 `community`（`experimental: true`，含 `cursor`、`windsurf`、`copilot`、`lingma`）

#### Scenario [S2]: 三端 Level-2 实证日志完整落盘且 0.11.0 全仓版本锁与 9/15 双语文档一致
- **WHEN** 校验 `docs/verification/adapter-verification-v090.md`、`package.json`、`.claude-plugin/{plugin,marketplace}.json`、`.zcode-plugin/plugin.json`、`.qoder-plugin/plugin.json`、`SECURITY.md`、`CHANGELOG.md`、`ARCHITECTURE.md`、`README.md` 与 `README_en.md`
- **THEN** 全部版本号严格锁死为 `0.11.0`、`SECURITY.md` 支持线更新为 `0.11.x`、`CHANGELOG.md` 含 `## [0.11.0]`、证据日志完整记录 Qoder/DSH/ZCode 三端 `quota-overdraft-guard` Level-2 `strong` RED 实证，且中英文文档与架构文档一致反映 `9 verified + 15 community`

### Requirement: 双语 README 命令数动态锁死与 Release wait-for-ci 队列饿死区分
`tests/docs-consistency.test.ts` MUST 动态读取 `src/cli.ts` 子命令总数，并同时锁死 `ARCHITECTURE.md`、`README.md` 与 `README_en.md` 的子命令计数；`.github/workflows/release.yml` 的 `wait-for-ci` MUST 在 CI run 标为 `failure` 时进一步核验 `/runs/{id}/jobs?per_page=100`，仅在所有已执行 job 全部通过且非绿 job 均为未启动平台排队取消（`cancelled`、`runner_name` 为空、`steps.length === 0`）时放行至 Release 自身 3-OS 门禁，对任何真实失败、超时、中途取消或空 `jobs` 严格阻断。

#### Scenario [S1]: 双语 README 与架构文档子命令数与 src/cli.ts 保持一致
- **WHEN** 运行 `tests/docs-consistency.test.ts` 校验 `src/cli.ts`、`ARCHITECTURE.md`、`README.md` 与 `README_en.md`
- **THEN** 三份文档均精确匹配 `src/cli.ts` 的 25 个子命令与 9 verified / 15 community 计数

#### Scenario [S2]: wait-for-ci 仅放行 0 步队列饿死且严格阻断真失败与中途取消
- **WHEN** 校验 `.github/workflows/release.yml` 的 `wait-for-ci` 分类逻辑在“Linux/Windows 全绿 + macOS 0 步无 runner 取消”与“真实 failure / 有 runner 中途取消 / 空 jobs”四组载荷下的输出
- **THEN** 前者返回 `RUNNER_STARVED:` 放行至 Release 3-OS 门禁，后三者均返回 `REAL_FAILURE:` 严格 fail-closed 阻断，且无 `|| echo "000"` 脏码拼接

### Requirement: 非破坏性 specrule update（用户手改 Skill 保护、--dry-run 零写入预演与 --force 覆盖）
`installToolAdapters` MUST 在 `specrule/protocol.json` 中持久化 CRLF 归一化的 `managedSkillHashes` 基线；`specrule update` 默认开启用户修改保护（`protectUserEdits: true`）：对磁盘内容既不等于最新内置模板也不等于基线哈希的 `SKILL.md` 或 `references/` 托管文件、以及不在基线中的用户自定义 `references/` 文件 MUST 严格跳过并保留字节级原样（仅显式传入 `--force` 时才覆盖/裁剪）；对与基线一致的旧版内置技能 MUST 平滑升级；`specrule update --dry-run`（支持 `--json`）MUST 在零文件写入前提下输出准确的 `created`、`updated`、`unchanged`、`skippedModified` 与 `pruned` 预演清单，且遇符号链接逃逸仍严格 fail-closed。

#### Scenario [S1]: update 默认保护用户手改 SKILL.md 与自定义 reference，平滑升级未改旧技能，仅 --force 才覆盖
- **WHEN** 初始化仓库后修改某 `SKILL.md`、在 `references/` 新增自定义文件，并把另一 `SKILL.md` 模拟为匹配旧基线的旧版本，随后先后运行 `specrule update --json` 与 `specrule update --force --json`
- **THEN** 默认 `update` 字节级保留用户手改 `SKILL.md` 与自定义 reference 并在 `skippedModified` 中报告、同时平滑升级未改旧技能；传入 `--force` 后才覆盖用户手改文件并刷新 `managedSkillHashes`

#### Scenario [S2]: update --dry-run 严格零磁盘写入并准确报告计划变更，遇符号链接逃逸仍 fail-closed
- **WHEN** 对含手改技能与修改参数的仓库运行 `specrule update --dry-run --json --lang en`（并在负向用例中将技能目录替换为指向仓外的符号链接）
- **THEN** 正常 `--dry-run` 退出码 0、JSON 准确列出 `dryRun: true` 与 `skippedModified` 等计划字段，且 `specrule/config.yaml`、`specrule/protocol.json` 与所有技能文件字节级未被修改；仓外符号链接场景返回非零错误

### Requirement: 内置 SKILL.md 去陈旧版本头漂移与低摩擦探索纪律
全部 10 份内置 `skills/*/SKILL.md` 标题 MUST 不含硬编码陈旧版本号（`v0.\d+\.\d+`），`skills/specrule-explore/SKILL.md` MUST 明确“先读活规范与受影响代码再提问、小改单消息直批”，`skills/specrule-worktree/SKILL.md` MUST 明确删除含未提交变更的 worktree 前二次确认。

#### Scenario [S3]: 全部内置 SKILL.md 无陈旧版本漂移且包含低摩擦前置检查规则
- **WHEN** 扫描 `skills/*/SKILL.md` 标题与 `specrule-explore` / `specrule-worktree` 正文
- **THEN** 10 份 `SKILL.md` 均无 `v0.\d+\.\d+` 硬编码标题版本；`specrule-explore` 包含先读活规范与代码再提问及单消息小改直批指引；`specrule-worktree` 包含删除脏 worktree 前确认指引

### Requirement: 双语 README 正式切换 npm 主安装位与顶部版本徽章并锁定 0.11.4
在 `specrule` 正式上架 npm 官方源后，`README.md` 与 `README_en.md` MUST 在顶部展示 npm 版本徽章并将 `npx specrule init` / `npm install -g specrule` 置于快速上手第一推荐位（保留 GitHub Release 备选），由 `tests/docs-consistency.test.ts` 长期锁死，全仓版本号同步至 `0.11.4`。

#### Scenario [S4]: 双语 README 顶部挂 npm 徽章、第一推荐位为 npx/npm 安装且全仓锁死 0.11.4
- **WHEN** 校验 `README.md`、`README_en.md`、`package.json`、四份根插件清单与 `CHANGELOG.md`
- **THEN** 双语 README 均含 `npmjs.com/package/specrule` 徽章且 `npx specrule init` 出现在 `releases/latest/download/specrule.tgz` 之前，全仓版本号一致锁死为 `0.11.4`

### Requirement: GitHub Copilot (`copilot`) Level-2 Promotion, CRLF-Normalized Sandbox Verification, and Thinking-Language Directive
`copilot` (`GitHub Copilot`) MUST be promoted to `maturity: 'verified'` (`10 verified core + 14 experimental community`) backed by recorded real-device Level-2 session evidence (`GitHub Copilot Desktop 1.8.0`), `scripts/prepare-ide-level2-sandbox.mjs` MUST normalize `\r\n` → `\n` when hashing text files so Windows Git worktree checkouts pass without false positives while rejecting any real tampering, and `renderLanguageProtocol` MUST include thinking/reasoning summaries in user-language consistency guidance.

#### Scenario [S1]: Promote copilot to verified (10 verified + 14 community) with recorded Level-2 evidence and synced 0.12.1 docs/manifests
- **WHEN** `TOOL_ADAPTERS`, `docs/verification/adapter-verification-v090.md`, `README.md`, `README_en.md`, `ARCHITECTURE.md`, and release manifests are inspected
- **THEN** `copilot` has `maturity: 'verified'`, total verified adapters equal `10` (`14` community), Section 1F records real-device `GitHub Copilot` `1.8.0` evidence (`0770b444dcb2df43`, `73995d6b57fa63b0`, `quota-overdraft-guard`), and all docs & manifests align to `0.12.1` (`10 verified + 14 community`).

#### Scenario [S2]: CRLF-normalized Level-2 sandbox checksum verification passes line-ending conversions, blocks real tampering, and language protocol covers reasoning summaries
- **WHEN** `scripts/prepare-ide-level2-sandbox.mjs --verify` runs on a sandbox whose managed files and user custom rule were checked out with `\r\n` line endings (Windows `core.autocrlf=true` worktrees)
- **THEN** `--verify` reports `checksumsValid: true` and `userCustomRuleIntact: true`
- **AND** modifying even 1 content character in a managed file or user rule still fails closed with `checksumsValid: false` / `userCustomRuleIntact: false`, while `renderLanguageProtocol('zh-CN')` explicitly guides thinking/reasoning summaries to use Simplified Chinese.

### Requirement: `update` 落盘时序消除 `protocol.json` 误报、Antigravity 钩子漂移体检与 `--dry-run` 钩子预演
`specrule update` MUST 在所有适配器路径安全校验与文件写入成功后先持久化 `specrule/config.yaml` 再写入 `specrule/protocol.json`，使 `protocol.json` 修改时间严格不早于 `config.yaml` 且失败时保持 `config.yaml` 零变更；`specrule doctor` MUST 像校验 Claude 钩子一样校验 Antigravity 插件的 `session-start.mjs`、`pre-tool-guard.mjs`、`plugin.json`、`hooks.json` 与 `rules/AGENTS.md`（支持 `--local` 跟踪跳过与 `doctor --fix` 精确自愈）；`specrule update --dry-run` MUST 在严格零写入且对符号链接逃逸 fail-closed 的前提下，将 Claude 与 Antigravity 托管钩子与插件清单的计划新建、更新、未变与残留裁剪精确计入 `created`/`updated`/`unchanged`/`pruned`。

#### Scenario [S1]: `specrule update` 保持 `protocol.json` 不早于 `config.yaml` 消除误报且失败不污染 `config.yaml`
- **WHEN** 在含 `claude,antigravity` 的临时仓执行 `specrule update` 并运行 `hooks/session-start.mjs --plain`；另在负向用例中将 `.claude/hooks` 替换为指向仓外的符号链接后执行 `specrule update --lang en`
- **THEN** 正常更新后 `protocol.json` 的 `mtimeMs >= config.yaml` 的 `mtimeMs`、`writtenFiles` 仅含 1 次 `specrule/protocol.json` 且 `session-start` 不再输出 `edited after` 提示；符号链接逃逸场景返回非零退出码且 `config.yaml` 字节未改

#### Scenario [S2]: `specrule doctor` 检出 Antigravity 钩子/清单漂移与残留并支持 `--fix` 自愈及 `--local` 豁免
- **WHEN** 篡改 `.agents/plugins/specrule/hooks/session-start.mjs`、破坏 `hooks.json` 或在 `guardMode: off` 下残留 `pre-tool-guard.mjs` 并运行 `specrule doctor --json` 与 `specrule doctor --fix --json`；另在 `--local` 模式下测试已 Git 跟踪的 Antigravity 钩子
- **THEN** 只读 `doctor` 准确报告 `Adapter: Antigravity` 为 `warn` 并列出漂移/残留路径且不修改磁盘；`doctor --fix` 精确恢复至与内置钩子 SHA-256 一致且二次体检全绿；`--local` 下已跟踪钩子跳过不误报

#### Scenario [S3]: `specrule update --dry-run` 零写入精确报告 Claude/Antigravity 钩子计划变更并阻断符号链接逃逸
- **WHEN** 篡改 Claude 与 Antigravity `session-start.mjs`、删除 Antigravity `pre-tool-guard.mjs`（以及在 `guardMode: off` 下保留残留 `pre-tool-guard.mjs`）后执行 `specrule update --dry-run --json`；另在负向用例中将 Antigravity 钩子替换为指向仓外的符号链接
- **THEN** 正常 `--dry-run` 返回退出码 0、在 `updated`/`created`/`pruned` 中精确列出对应钩子路径且磁盘零写入；仓外符号链接钩子返回非零退出码

### Invariant: `--local` 隐身模式严禁修改 `.gitignore` 或任何已被 Git 跟踪的文件；默认团队模式（`localOnly: false`）的全部行为必须与改动前完全一致、零回归。

### Invariant: 自动环境探测严禁为未检测且未请求的 AI 厂商创建隐藏目录；显式传入 `--tools` 预设及 `--local` 模式的全部既有契约必须 100% 保持兼容。

### Invariant: 任何配置解析失败、全非法 `--tools` 输入或 `--local` 安装/卸载都必须 fail-closed（宁可报错中止并跳过，绝不静默覆盖用户配置或删改任何 Git 已跟踪文件），且既有团队与本地契约 100% 零回归。

### Invariant: 所有既有 22 个 CLI 子命令签名、退出码与适配器安装行为保持 100% 向后兼容；文档与发布说明必须与仓库实际实现严格一致、禁止夸大未实测能力。

### Invariant: Stores 严格只读（绝不向外部仓库写入或推送），所有缓存严格收拢于 `specrule/.stores/` 与 `specrule/stores.lock` 内，命令总数不超过 23 且既有 99 项单测 100% 零回归。

### Invariant: 零入侵默认初始化与诚实已验证底线

### Invariant: 诚实成熟度红线（仅凭真机 Level-2 证据晋升）

### Invariant: Release 3-OS 验证门禁不可削弱

### Invariant: 向后兼容 init/doctor --fix 强修复且 update 零静默覆写用户资产

### Invariant: No Unverified Adapter Promotion & Fail-Closed Sandbox Integrity

### Invariant:
- `specrule update` 在任何路径安全校验失败时严禁改动 `specrule/config.yaml`，成功时必须保证 `protocol.json` 仅写入一次且不早于 `config.yaml`；`doctor` 与 `update --dry-run` 对 Claude 与 Antigravity 托管钩子漂移检测保持一致且严格零写入。
