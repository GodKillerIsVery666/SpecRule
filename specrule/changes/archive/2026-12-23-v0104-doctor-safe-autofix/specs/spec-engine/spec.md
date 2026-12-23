# Delta Specification: spec-engine

## ADDED Requirements

### Requirement: `specrule doctor --fix` 安全白名单一键自愈、幂等校验与防绕过边界
`specrule doctor` MUST 默认保持严格只读（未传 `--fix` 时零文件写入），并新增显式 `--fix` 选项执行白名单自愈与修复后强制复检：
1. 允许自动修复的白名单动作仅限两类可逆、幂等、非业务修复：
   - **`adapters-and-hooks`**：修复缺失或 SHA-256 漂移的通用/适配器技能、托管规则/指令块、Claude 托管 Hook 脚本（`.claude/hooks/specrule-*.mjs`）与 `--local` 本地排除块（`.git/info/exclude`），完整遵守 `tool-adapters` `--local` 隐身不变量（严禁修改 `.gitignore` 或任何已被 Git 跟踪的文件）。
   - **`spec-index`**：检测并原子重建缺失、损坏或与 `specrule/specs/*/spec.md` 漂移的 `specrule/spec-index.json`（新增缺失能力、清理已删能力、刷新不变量与关键词），且 MUST 严格保留既有仍在活规范中的 `contractTests` 基线（绝不降低或静默删除契约基线，防 `CONTRACT_TEST_SHRINK`）。
2. `doctor` MUST 识别超期未更新的活跃变更（`staleDays`）并以 `warn` 给出 `specrule abandon` 建议，但 `--fix` MUST 严禁自动删除/归档任何变更目录、竞争计划目录、业务源码或测试文件，严禁执行 `git` 写操作或远程网络抓取。
3. `--fix` MUST 输出修复前后差异（`before -> after`）与幂等性保证（二次执行 `applied` 为空且零写入）；当存在无法自愈的 `fail`（如缺失/损坏 `config.yaml`、`--local` 与已跟踪 `config.yaml` 冲突、规格验证失败或 `block` 模式下的竞争计划目录）时 MUST 保持非零退出码且绝不掩盖错误。

#### Scenario [S1]: 默认只读诊断并精准检出漂移适配器、漂移 Hook 与漂移 `spec-index.json`
- **GIVEN** 仓库已初始化 SpecRule，但 `.claude/skills/specrule-tdd/SKILL.md` 被篡改、`.claude/hooks/specrule-pre-tool-guard.mjs` 被篡改，且 `specrule/spec-index.json` 被删除或损坏
- **WHEN** 运行 `specrule doctor --json`（不传 `--fix`）
- **THEN** 诊断准确报告适配器/Hook 漂移与 `spec-index.json` 异常，且文件系统零写入（篡改与缺失状态保持原样）。

#### Scenario [S2]: `specrule doctor --fix` 一键白名单自愈适配器、Hook 与 `spec-index.json`（保留契约基线）且二次运行严格幂等
- **GIVEN** 仓库存在漂移的适配器技能/托管 Hook，以及缺失新增能力或 `invariants` 漂移但带有既有 `contractTests` 基线的 `specrule/spec-index.json`
- **WHEN** 连续两次运行 `specrule doctor --fix --json`
- **THEN** 第一次执行修复适配器/Hook 与 `spec-index.json`，复检全部转 `ok`（退出码 `0`），输出清晰 `before -> after` 变更记录，且既有活规范的 `contractTests` 基线完整保留未缩水；第二次执行 `applied` 为空（零写入、严格幂等）。

#### Scenario [S3]: `--local` 隐身模式下 `doctor --fix` 严守零跟踪污染与零 `.gitignore` 写入
- **GIVEN** 仓库在 `workflow.localOnly: true` 隐身模式下运行，`.gitignore` 与某托管指令文件已被 Git 跟踪，且 `.git/info/exclude` 排除块被删除、本地未跟踪技能被篡改
- **WHEN** 运行 `specrule doctor --fix --json`
- **THEN** `.git/info/exclude` 与未跟踪本地技能恢复同步，而 `.gitignore` 与所有已被 Git 跟踪的文件内容字节级未变；若 `specrule/config.yaml` 本身已被 Git 跟踪且启用 `localOnly: true`，`doctor --fix` 必须 fail-closed 拒绝写入并返回非零退出码。

#### Scenario [S4]: 黑名单/不可自愈失败项与过期变更绝不误删且绝不掩盖非零退出码
- **GIVEN** 仓库存在竞争计划文件 `docs/plans/rogue.md`（`guardMode: block`）、无效 YAML 的变更或超期活跃变更（`updatedAt` 超过 30 天）
- **WHEN** 运行 `specrule doctor --fix --json`
- **THEN** `docs/plans/rogue.md`、超期活跃变更目录与业务源码均原封不动，`skippedManual` 明确列出需人工处理项，且命令因未解决 `fail` 必须返回非零退出码（`exitCode !== 0`）。

#### Scenario [S5]: `config.yaml` 缺失或损坏时 fail-closed 零写入，且版本锁与 `CHANGELOG.md` 同步至 `v0.10.4`
- **GIVEN** 空目录或 `specrule/config.yaml` 为非法 YAML 语法
- **WHEN** 运行 `specrule doctor --fix --json`
- **THEN** 命令拒绝执行任何写入并返回非零退出码（`applied: []`）；本仓 `package.json` 与插件清单一致锁定 `0.10.4+` 且 `CHANGELOG.md` 包含 `## [0.10.4]`。

### Invariant:
- `specrule doctor --fix` MUST 严格限定白名单范围（仅托管适配器/Hook/排除块同步与保留既有 `contractTests` 基线的 `spec-index.json` 重建），严禁修改业务源码、`tests/`、`.gitignore`（`--local` 下严禁修改任何 Git 已跟踪文件）、竞争计划目录或活跃变更，且绝不绕过任何验证门禁或掩盖剩余 `fail` 退出码。
