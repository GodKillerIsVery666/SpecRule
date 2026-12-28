# Delta Spec: spec-governance

## ADDED Requirements

### Requirement: 交接输出边界、托管块与更新命令安全加固
`specrule handoff` 严禁覆盖仓库内任何治理证据、活规范、变更目录、钩子或配置路径，且输出中必须剥离 ANSI 转义与控制字符；`managed-block` 必须按 CommonMark 4 列制表符展开识别缩进代码块；`specrule update` 在共享存储同步失败时严禁输出成功绿勾或同步污染索引。

#### Scenario [S1]: 交接输出拒绝覆盖受保护路径并剥离 ANSI 控制序列
- **GIVEN** 存在活跃变更及含 ANSI 转义字符的活规范不变量与 `specrule-forbid` 护栏
- **WHEN** 调用 `writeHandoffFileSafely` 尝试写入 `specrule/specs/`、`specrule/spec-index.json`、`specrule/changes/<id>/evidence.md`、`.red-receipt.json`、`.reviewed-snapshot.json`、`.claude/hooks/` 或 `.husky/`，或调用 `buildHandoffSummary` / `renderHandoffMarkdown` 生成交接摘要
- **THEN** 所有受保护路径写入均被拒绝并抛出 `INVALID_ARGUMENT`，正常仓外或普通工作路径仍可写入，且交接摘要与 Markdown 不包含任何原始 ANSI 转义或控制字符

#### Scenario [S2]: 托管块保留空格加制表符缩进代码块且 update 在存储失败时诚实报错
- **GIVEN** Markdown 文档包含 ` \t<!-- SPECRULE:START -->` 构成的 4 列缩进代码块，以及配置了不可达共享存储的 `specrule/config.yaml`
- **WHEN** 执行 `applyCustomManagedBlock` 与 `runUpdateCommand`
- **THEN** 空格加制表符缩进代码块内的示例标记被完整保留不被篡改，且 `runUpdateCommand` 在 `storeRes.ok === false` 时返回退出码 `1`、不打印成功绿勾 `✔` 且不向索引写入半残外部存储

### Requirement: 复审快照防软链隐身与跨行高危注入阻断
`collectWorkspaceSnapshot` 与 `refreshReviewAfterImportantFix` 必须纳入目录树与工作区符号链接/联接指纹，并在审查后增量修复中同时识别新增行与跨行拼接后新引入的高危安全信号。

#### Scenario [S3]: 审查后新增软链/联接或跨行拆分 SQL 注入均阻断 --refresh-review
- **GIVEN** 一个已通过 `standard` 级审查的普通变更，且生产代码原有未插值的多行 `SELECT * FROM users` 字面量
- **WHEN** 审查后在 `specrule/specs/` 或 `src/` 下引入目录联接/符号链接，或仅修改后续一行拼接 `+ " WHERE id=" + id;` 构成跨行 SQL 注入后执行 `refreshReviewAfterImportantFix`
- **THEN** 两种攻击路径均抛出 `REVIEW_REFRESH_DENIED` 阻断快捷刷新，而审查后不含高危信号且无软链变更的小幅安全修复仍可正常放行

### Requirement: 工作树联接逃逸与分离头数据保护
`createChangeWorktree` 必须拒绝向符号链接/目录联接指向的 `<repo>-worktrees` 创建工作树；`mergeChangeWorktree` 必须在关联工作树处于分离头（detached HEAD）或偏离记录分支时 fail-closed 拒绝合并清理，避免静默销毁未合并提交。

#### Scenario [S4]: 阻断工作树根联接逃逸并保护分离头未合并提交不被 --clean 销毁
- **GIVEN** `<repo>-worktrees` 被预置为指向仓外目录的目录联接，或另一关联工作树被切换至 detached HEAD 并新增未合并提交
- **WHEN** 分别调用 `createChangeWorktree` 与 `mergeChangeWorktree(..., { clean: true })`
- **THEN** 两者均抛出 `WORKTREE_ERROR` 阻断执行，仓外目录零写入，分离头关联工作树及其提交被完整保留，正常位于声明分支的提交仍可正常合并清理

### Requirement: 校验器证据精确匹配与基线重锚凭证联动失效
`verifier` 在复用新鲜验证证据时必须基于 CommonMark 代码块遮罩并精确校验 `(exit 0, <ms>ms)` 格式，且直接执行优化必须校验目标为普通文件；`reanchorChangeBaseline` 改写基线锚点时必须同步清除陈旧的验证指纹、审查与探针凭证。

#### Scenario [S5]: 校验器拒绝伪造 exit 0999 证据复用并禁止将目录当作直连可执行文件
- **GIVEN** `evidence.md` 中存在伪造的 `(exit 0999, 10ms)` 通过行，或将绝对目录路径传入 `verifyChange` 的 `testCommand`
- **WHEN** 分别以 `reuseFreshVerification: true` 和目录 `testCommand` 调用 `verifyChange`
- **THEN** 伪造的 `exit 0999` 证据被拒绝复用（触发真实重跑），目录路径不再误走 `shell: false` 触发 `spawn ... ENOENT/EACCES`，真实合法 `(exit 0, <ms>ms)` 证据仍可正常复用

#### Scenario [S6]: 基线重锚同步作废陈旧验证指纹、审查记录与复审快照
- **GIVEN** 一个已记录 `verifiedFingerprint`、`review` 批准与 `.reviewed-snapshot.json` 的变更在提交新代码后执行基线重锚
- **WHEN** 调用 `reanchorChangeBaseline(repo, changeId, 'HEAD')`
- **THEN** `.specrule.yaml` 中的 `baseSha`/`baseTree` 与本地锚点 ref 更新至目标提交，同时 `verifiedFingerprint`、`verifiedAt`、`verifiedArtifactsFingerprint`、`verifiedCommandsDigest`、`review`、`probe` 及 `.reviewed-snapshot.json` 全部被同步清除

### Invariant: 治理证据保护、复审防绕过与工作树安全不变量
- 任何 `handoff --out` / `--temp` 写入严禁覆盖 `specrule/specs/`、`specrule/changes/`、`specrule/spec-index.json` 或钩子目录，且不得将未清洗的 ANSI 控制序列注入交接上下文。
- 复审快照与 `--refresh-review` 严禁静默忽略符号链接/目录联接或放行跨行拆分引入的高危安全信号；工作树清理严禁静默销毁分离头未合并提交；基线重锚严禁保留旧基线上的验证与审查凭证。
