## ADDED Requirements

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

### Invariant: 任何配置解析失败、全非法 `--tools` 输入或 `--local` 安装/卸载都必须 fail-closed（宁可报错中止并跳过，绝不静默覆盖用户配置或删改任何 Git 已跟踪文件），且既有团队与本地契约 100% 零回归。
