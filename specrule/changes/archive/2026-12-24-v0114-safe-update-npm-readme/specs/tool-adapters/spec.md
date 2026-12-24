# Delta Spec: tool-adapters

## ADDED Requirements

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

## Invariants

### Invariant: 向后兼容 init/doctor --fix 强修复且 update 零静默覆写用户资产
`installToolAdapters` 默认保持 `protectUserEdits: false` 以 100% 兼容 `init` 与 `doctor --fix` 修复契约；`specrule update` 默认必须保护用户手改 skill 与自定义 reference，`--dry-run` 绝不产生任何磁盘副作用。
