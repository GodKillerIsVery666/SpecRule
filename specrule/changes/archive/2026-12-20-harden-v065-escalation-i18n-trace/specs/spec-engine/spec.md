# Delta Spec: spec-engine

## ADDED Requirements

### Requirement: Lossless Quick-to-Full Escalation & Aligned Risk Classification
当 `quick` 模式变更在 `verify --close` / `finish` 中命中高危域触发 `QUICK_ESCALATION_REQUIRED`（exit 4）时，引擎 SHALL 自动以 `noTasks: true` 升级为 `full` 模式、无损迁移 quick `spec.md` 中的场景与不变量至增量规范（幂等不覆盖既有增量规范）、记录 `escalatedFromQuick` 审计元数据并输出无矛盾的确定性续接指引；同时风险分类器 SHALL 识别 `createHmac`/`timingSafeEqual`/`hmac.new`/`hmac.compare_digest` 与带边界切词的 `token`/`tokens` 域且对 `tokenizer` 零误报。

#### Scenario [S1]: quick 触发 exit 4 时无损迁移微规格、不生成空 tasks 并拒绝空白 RED 豁免
- **GIVEN** 一个 `quick` 变更已写实 `spec.md`（含 `[S1]`/`[S2]` 与 `Invariant`）且修改了高危文件
- **WHEN** 执行 `specrule verify <id> --close` 触发 exit 4，随后再调用 `upgradeChangeMode` 或带空白 `--allow-no-red` 运行 `finish`
- **THEN** 升档后不生成空 `tasks.md`、`specs/<cap>/spec.md` 保留原 `[S1]`/`[S2]` 与 `Invariant` 且再次升档不覆盖；`.specrule.yaml` 记录 `escalatedFromQuick: true`；exit 4 输出不含过时的 `specrule mode` 提示且给出明确续接路径；空白 `--allow-no-red` 被拒绝且绝不自动免除 RED

#### Scenario [S2]: 风险分类器识别加密签名与 token 域并对 tokenizer 零误报
- **GIVEN** 改动文件分别为含 `createHmac`/`timingSafeEqual` 的 `src/cache/tokenCache.ts`、含 `hmac.new` 的 Python 文件、以及纯解析器 `src/utils/tokenizer.ts`
- **WHEN** 调用 `computeReviewPlan` 计算评审层级
- **THEN** `tokenCache.ts` 与 `hmac.new` 改动均升至 `strict`，而 `src/utils/tokenizer.ts` 保持 `light`

### Requirement: Safe Unicode Capability Names
`sanitizeCapabilityName` SHALL 安全支持中文等 Unicode 能力名（`createChange` / `upgradeChangeMode`），同时对非法或高危名称抛出 `INVALID_CAPABILITY_NAME` 而绝不静默落盘到 `specs/spec.md`。

#### Scenario [S3]: 合法中文/ASCII 能力名正确建目录，非法路径穿越与保留名直接抛错
- **GIVEN** 合法输入 `计费`、`用户-认证`、`billing-core` 以及非法输入 `""`、`..`、`a/b`、`CON`、`nul.txt`、`...`、`***`
- **WHEN** 调用 `sanitizeCapabilityName` 或 `createChange(..., { capability })`
- **THEN** 合法输入生成对应 `specs/<cap>/spec.md`；全部非法输入均抛出 `INVALID_CAPABILITY_NAME`

### Requirement: Python Docstring Scenario Traceability
`scanScenarioTraceability` SHALL 识别 Python `def test_*` / `async def test_*` 函数体首条逻辑语句中的标准 docstring（`"""`/`'''`/`"`/`'` 及 `r`/`u` 前缀）所含 `[Sn]` / `@spec Sn` 标签，同时严格隔离函数体普通字符串、f-string 与相邻测试函数。

#### Scenario [S4]: 映射 Python 首语句 docstring 标签并排除函数体字符串、f-string 与多装饰器跳过测试
- **GIVEN** `.py` 测试文件含标准 docstring `[S1]`、多行签名 `async def test_*` 下的 `r"""@spec S2"""`、f-string `f"[S3]"`、函数体第二行字符串 `"[S4]"`、以及多装饰器 `@pytest.mark.skip` 下的 `[S5]`
- **WHEN** 调用 `scanScenarioTraceability`
- **THEN** `S1` 与 `S2` 成功映射，`S3` 与 `S4` 保持未映射，`S5` 标记为 `skipped`

### Requirement: Clean Uninstall Empty Ancestors, Unicode Worktree Listing & Stale Conflict Hints
`uninstallToolAdapters` SHALL 仅在受控工具目录白名单内安全向上清理空父目录（不跟随符号链接、不越过 `projectRoot`、遇用户文件即停）；`listWorktrees` SHALL 使用 `-c core.quotepath=false`；陈旧活跃变更（≥14 天）SHALL 在 `CROSS_CHANGE_CONFLICT` 与 `list` 中标注 `[STALE: Xd]` 与 `specrule abandon` 建议。

#### Scenario [S5]: 卸载清理受控空父目录、保护用户文件并正确列出 core.quotepath=true 下的中文 worktree
- **GIVEN** 已执行 `--local` 初始化的仓库及含中文目录且 `core.quotepath=true` 的 worktree
- **WHEN** 运行 `uninstallToolAdapters(..., { purgeSpecs: true })`（含无用户文件与有 `.claude/custom.txt` 两种场景）及 `listWorktrees`
- **THEN** 无用户文件时 `.claude/commands` 与 `.claude` 被完整清理，有 `.claude/custom.txt` 时完好保留；`listWorktrees` 返回未转义的中文路径

#### Scenario [S6]: 陈旧冲突变更标注 STALE 天数与 abandon 命令且不改变退出码
- **GIVEN** 存在更新时间超过 14 天且修改同一 Requirement 的活跃变更 `old-stale`
- **WHEN** 校验冲突变更或运行 `specrule list`
- **THEN** 告警与列表标注 `[STALE: Xd]` 与 `specrule abandon old-stale --reason "..."`，不自动删除目录且不破坏原退出码语义

### Invariant: 任何升档、能力名归一化、Docstring 追溯、卸载清理与陈旧提示增强都绝不能静默绕过 TDD RED/STRICT 探针门禁、绝不能发生路径穿越或误删用户非受控文件
