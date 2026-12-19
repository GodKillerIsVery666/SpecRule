# spec-engine 增量规范（Delta Spec）

## ADDED Requirements

### Requirement: Monorepo Subdirectory Git Path Normalization and Lifecycle Closure
系统 MUST 在同根 Monorepo 子目录（`projectRoot` 为 Git 仓库根目录下的子包目录，如 `packages/ledger/`）中通过统一 Git 上下文与 NUL 分隔（`-z`）解析器对齐仓根相对路径与子项目相对路径，确保 Worktree 多切片顺序合并、审查简报与风险分级、Diff-to-Test 审计、TDD RED 快照与主元数据守卫以及 `spec-index.json` 活规范契约绑定全链路准确闭环。

#### Scenario [M1]: Monorepo 子目录顺序合并多切片且精确拦截越界修改
- **GIVEN** 在同根 Monorepo 子目录 `packages/ledger/` 中创建同一变更的两个互不重叠切片工作树（`s1` 与 `s2`），且工作树内修改了各自声明的 `touchGlobs`
- **WHEN** 连续执行 `mergeChangeWorktree(..., { slice: 's1', clean: true })` 与 `mergeChangeWorktree(..., { slice: 's2', clean: true })`（中间不做任何额外 git commit）
- **THEN** 主工作树对 `packages/ledger/specrule/` 下的 `.specrule.yaml` 更新不误报阻塞脏文件，两次合并均成功；若切片修改了子目录内越界文件或同级包越界文件，`getChangeWorktreeStatus` 与合并守卫仍拒绝并抛出 `WORKTREE_WRITE_SET_CONFLICT`

#### Scenario [M2]: Monorepo 审查简报过滤子目录 specrule 元数据、保留合法 `src/dist` 且继续审计同级包风险
- **GIVEN** 在 `packages/ledger/` 中存在已合并与未提交改动，包含 `packages/ledger/specrule/changes/<id>/.specrule.yaml`、`packages/ledger/src/dist/helper.ts`、`packages/ledger/dist/bundle.js` 及同级包高风险文件 `packages/other/src/auth.ts`
- **WHEN** 执行 `computeReviewPlan` 与 `buildReviewBrief`
- **THEN** `productionFiles` 与 `.review-brief.md` 绝不包含 `.specrule.yaml` 或 `dist/bundle.js`，合法生产文件 `src/dist/helper.ts` 被保留为生产文件，且同级包 `packages/other/src/auth.ts` 仍被纳入审查并触发 `strict` 风险分级

#### Scenario [M3]: Monorepo Diff-to-Test 准确处理合并、未提交、重命名与非 ASCII 测试文件
- **GIVEN** 在 `packages/ledger/` 中通过 `worktree merge` 合并新增测试文件，并在工作区中重命名测试文件或新增含非 ASCII 路径的测试文件，且存在测试用例删减（shrink）的负向场景
- **WHEN** 执行 `computeDiffToTestAudit`
- **THEN** 现存测试文件绝不因双前缀拼接被误报为 `DELETED`，`addedTestCases > 0` 准确统计，且重命名后用例数减少时通过原始仓根 `gitPath` 查回基线并准确检出 `shrunkTestFiles`

#### Scenario [M4]: Monorepo RED 快照精准收敛脏测试文件且联动工作树主元数据异常 fail-closed
- **GIVEN** 在 `packages/ledger/` 中已有未改动的历史测试文件 `tests/settlement.test.ts` 与新写入的失败脏测试文件 `tests/fee-engine.test.ts`；另在联动切片工作树中存在相对路径 `worktreeSlices` 或损坏的主工作树 `.specrule.yaml`
- **WHEN** 在子目录执行 `recordRedReceipt`，以及在联动工作树中针对相对 `worktree` 记录或损坏主 `.specrule.yaml` 执行 `recordRedReceipt`
- **THEN** 子目录 RED 快照仅收录脏测试 `tests/fee-engine.test.ts`（不拉入未改动的 `tests/settlement.test.ts`）；联动工作树中相对路径切片与损坏的主工作树 `.specrule.yaml` 均被拒绝并抛出 `RED_RECEIPT_INVALID`

#### Scenario [M5]: Monorepo 归档正确绑定 `contractTests`、兼容历史带前缀契约并清理僵尸 `worktreeSlices`
- **GIVEN** 在 `packages/ledger/` 中完成工作树合并与验证准备归档，且变更元数据残留目录与分支均已不存在的僵尸 `worktreeSlices`；另存在历史遗留的带子目录前缀 `packages/ledger/tests/...` 契约记录
- **WHEN** 执行 `updateSpecIndex`、`archiveChange` 与 `checkLivingContractIntegrity`
- **THEN** `spec-index.json` 的 `contractTests` 准确绑定为子项目相对路径且非空，`paths` 不含 `specrule/` 泄漏，归档后的 `.specrule.yaml` 清理僵尸切片（保留活跃切片），且 `checkLivingContractIntegrity` 对历史带前缀契约路径保持向后兼容与缩减拦截

### Invariant: Monorepo 子目录 Git 路径归一化严禁对 `git ls-files` 二次去前缀，严禁因跳过同级包改动而漏审跨包高风险修改，且严禁破坏既有单仓根路径与活规范契约保护。
