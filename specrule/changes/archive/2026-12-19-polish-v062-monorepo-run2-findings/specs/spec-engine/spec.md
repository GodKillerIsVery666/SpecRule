# spec-engine 增量规范（Delta Spec）

## ADDED Requirements

### Requirement: Deep Monorepo Diff-Stat Filtering, Trace-Backed Contract Binding, and Committed-RED Scoping
系统 MUST 在深层 Monorepo 路径与「主分支提交 RED 测试 → 切片工作树仅改生产代码 → 归档」工作流中保持 `.review-brief.md` 零 `.specrule.yaml` 泄漏、`spec-index.json#contractTests` 非空准确绑定及已提交 RED 测试快照精准收敛。

#### Scenario [R1]: 深层 Monorepo 路径下 `.review-brief.md` 不因 `git diff --stat` 省略号截断而泄漏 `.specrule.yaml`
- **GIVEN** 在深层嵌套路径（如 `packages/ledger/specrule/changes/very-long-monorepo-change-name/.specrule.yaml`）修改了 `.specrule.yaml` 且存在生产改动
- **WHEN** 执行 `buildReviewBrief`
- **THEN** `Tracked Diff Stat` 与整份 `.review-brief.md` 均不包含 `.specrule.yaml` 或 `specrule/changes/` 噪声行

#### Scenario [R2]: 1-Pass 主分支提交 RED + 切片仅改生产代码归档后 `contractTests` 仍准确绑定
- **GIVEN** 在 `packages/ledger/` 主分支先提交带 `[S1]`/`[S2]` 标签的测试文件，再通过 Worktree 切片仅修改 `src/` 并 `merge --clean`（`git diff HEAD` 与 `mergedCommits` 均不含测试文件）
- **WHEN** 执行 `archiveChange` / `updateSpecIndex`
- **THEN** `spec-index.json` 的 `contractTests` 准确绑定带场景标签的测试文件及用例基线（非空），且不误绑定无标签的无关测试文件；若文件不存在或用例数为 0 则安全忽略不报错

#### Scenario [R3]: 已提交 RED 测试配合显式 `--test` 文件路径时 RED 快照精准收敛且非法/不存在路径安全回退
- **GIVEN** 工作树无脏测试文件（`tests/fee-committed.test.mjs` 与 `tests/settlement.test.mjs` 均已提交）
- **WHEN** 执行 `recordRedReceipt(..., { testCommand: 'node --test tests/fee-committed.test.mjs' })`；以及当命令未指定具体测试文件或包含不存在路径时
- **THEN** 显式指定存在测试文件时快照仅包含 `tests/fee-committed.test.mjs`（不拉入无关 `tests/settlement.test.mjs`）；未指定或不存在时安全回退全量测试扫描不崩溃

### Invariant: `updateSpecIndex` 纳入场景追踪测试文件时绝不得绑定不存在的幽灵文件或跨越子项目边界，且 `recordRedReceipt` 在未显式传入测试文件时必须保留既有全量扫描兼容行为。
