# spec-engine 增量规范（Delta Spec）

## ADDED Requirements

### Requirement: 活规范索引同源一致与回滚守恒（LEAD-1 / HB-1 / HB-3）
`updateSpecIndex`、`inspectSpecIndexHealth`、`repairSpecIndexSafely`、`executeSpecSplit` 与 `buildEffectiveEntries` MUST 复用同一套规范化规则计算 `keywords`（含扩齐 `crates|libs|apps|services|cmd|internal` 的死路径过滤）、`guardrailScopes`（按作用域编译提取）与上限 32 条的新近优先 `aliases`（且不得将活规范中从未存在过的虚构示例路径塞入 `aliases`）；`buildEffectiveEntries` MUST NOT 在活规范已清空不变量时滞留陈旧缓存；`archiveChange` 在移动目录失败回滚时 MUST 同步恢复 `specrule/spec-index.json`。

#### Scenario [S1]: `finish` → `doctor` 零漂移且 `guardrailScopes` 与回滚 100% 守恒
- **GIVEN** 含虚构示例路径（`src/FakeExample.java`、`crates/fake/lib.rs`）与作用域护栏（`specrule-forbid`）的活规范
- **WHEN** 依次执行 `updateSpecIndex`、`inspectSpecIndexHealth`、`repairSpecIndexSafely` 与 `executeSpecSplit`
- **THEN** `inspectSpecIndexHealth` 立即报 `ok` 零漂移，`guardrailScopes` 在 `doctor --fix` 与 `sync --split` 后完整保留，虚构路径不污染 `aliases` 且 `aliases.length <= 32`，`buildEffectiveEntries` 不滞留已删不变量与陈旧关键词

### Requirement: Diff-to-Test 基线区间全覆盖与负向断言精准统计（LEAD-2 / HB-2）
`computeDiffToTestAudit` MUST 支持接收 `{ changeId, baseSha, baseTree, mergedCommits }`，通过 `resolveVerifiedBaselineDiffRange` 与 `resolveMergedCommitDirectGaps` 覆盖分支前置 RED 提交、切片合并区间与合并后直接提交；当本变更无新增测试正文时 MUST 返回 `addedNegativeAssertions = 0`，不得回退扫描全仓既有测试。

#### Scenario [S2]: 经典 Worktree 前置 RED 提交计入测试增量且纯生产改动不误报全仓负向断言
- **GIVEN** 变更先在主干提交 3 个新 RED 测试文件再经 `worktree merge` 合并切片生产代码，或一个零测试新增的纯生产改动
- **WHEN** 调用 `computeDiffToTestAudit(projectRoot, { changeId, baseSha, baseTree, mergedCommits })`
- **THEN** 前置 RED 测试文件被完整计入 `changedTestFiles` 与 `addedTestCases`（并可检出前置测试删减），纯生产改动返回 `addedNegativeAssertions === 0`

### Requirement: 盲探针变更级路径提示与仓根 `.probes/` 隔离巡检（LEAD-6 / H-7）
`probeFileHint(lang, changeId?)` 在传入 `changeId` 时 MUST 返回完整路径 `specrule/changes/<changeId>/.probes/<file>`；当变更 `.probes/` 为空但仓库根目录存在 `.probes/` 时 `staticAuditProbeFiles` MUST 给出精准目录错位提示；`NON_PRODUCTION_PATTERNS` MUST 排除 `.probes/`（防探针文件拉高生产行数），且 `doctor` MUST 对仓根残留 `.probes/` 发出只读 `warn` 告警（绝不自动删除）。

#### Scenario [S3]: 完整路径提示、错位诊断与 `doctor` 仓根 `.probes/` 告警
- **GIVEN** 仓库根目录误建 `.probes/__sr_probe_stray.rs` 且变更目录 `.probes/` 为空
- **WHEN** 调用 `probeFileHint('rust', 'chg-1')`、`isProductionSourcePath('.probes/__sr_probe_stray.rs')`、`staticAuditProbeFiles` 与 `specrule doctor`
- **THEN** `probeFileHint` 含 `specrule/changes/chg-1/.probes/`，`isProductionSourcePath` 返回 `false`，`staticAuditProbeFiles` 报错明确提示移出仓根 `.probes/`，`doctor` 报出 `warn`

### Requirement: 空脚手架阶段推断与阶段卡底行保活（LEAD-3 / H-4）
`getChangeSummary` / `inferPhaseAndNextStep` 对 `full` 模式仍含模板占位符的变更 MUST 停留在 `propose` 阶段，对已填规范但 `--no-tasks` 且 `requireTdd !== false` 尚无 RED 凭证与有效验证取证的变更 MUST 停留在 `execute` 阶段（不再误标 `Execute ✔`）；`renderPhaseBrief` 在 12 行上限裁剪时 MUST 优先保留尾行 `Next:`。

#### Scenario [S4]: 空 `full --no-tasks` 脚手架不误标 `Execute ✔` 且长护栏不吞 `Next:`
- **GIVEN** 刚由 `specrule new <id> --mode full --no-tasks -c demo` 创建的空变更、填入真实规范后的未验证变更、以及含 12+ 条护栏的阶段卡
- **WHEN** 调用 `getChangeSummary` 与阶段卡渲染函数
- **THEN** 空脚手架阶段为 `propose`，填完规范后无 RED 时阶段为 `execute`，阶段卡裁剪后始终包含 `Next:` 行

### Requirement: 失败类检查清单领域精准化与样式文件仅免计行数（LEAD-4）
`detectBehaviorDomains` MUST 去除 `\r\n`/`.split(`/`store`/`rate` 等泛化误匹配，避免纯 HTTP/Rust 存储代码误触发 CSV 与支付并发模板噪声；纯样式表（`.css`/`.scss`/`.sass`/`.less`）仅豁免 `changedProductionLines`（`sizeFloor` 行数统计），`.html` 与 `.js` MUST 继续留在 `productionFiles` 接受完整安全与护栏审查；Delta 模板 MUST 提示“未变不变量无需重复抄写”。

#### Scenario [S5]: 消除 HTTP/Rust 误报噪声同时保持 `.html` 安全审查
- **GIVEN** 含 `\r\n`/`.split(`/`JournalStore` 的 Rust HTTP 变更、以及同时修改 `.css`（300 行）与 `.html` 的前端变更
- **WHEN** 调用 `detectBehaviorDomains`、`computeReviewPlan` 与 `renderDeltaSpecTemplate`
- **THEN** 纯 HTTP/Rust 不误报 CSV 或支付并发检查项，真实 CSV/并发原语正常命中；`.css` 不抬高 `changedProductionLines` 而 `.html` 留在 `productionFiles`；Delta 模板包含不变量防重复提示

### Invariant: 索引规范化、基线审计补齐与噪声收紧绝不得削弱 `.html`/`.js` 安全扫描、不得在 `delta-merger`/`spec-split` 引入模糊不变量删除、且不得自动删除用户仓根 `.probes/` 文件。
