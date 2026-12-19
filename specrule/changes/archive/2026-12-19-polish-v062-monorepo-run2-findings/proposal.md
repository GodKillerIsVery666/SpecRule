# 变更提案：修复 Run2 单仓实战发现的简报截断、契约绑定与已提交 RED 收敛缺陷

- **变更 ID**: `polish-v062-monorepo-run2-findings` | **模式**: `full`

## 目标与范围（Why & Scope）
- **In Scope**:
  1. `src/core/review-planner.ts`：`git diff --stat` 增加 `--stat=200,160` 并在过滤规则中识别 `.../changes/.../.specrule.yaml` 截断行，彻底消除深层 Monorepo 路径在 `.review-brief.md` 的 `.specrule.yaml` 泄漏。
  2. `src/core/spec-index.ts`：`updateSpecIndex` 纳入 `scanScenarioTraceability` 映射的 `[Sn]` 测试文件，确保 1-Pass 主分支已提交 RED + Worktree 切片合并流程中 `spec-index.json#contractTests` 始终精准绑定而不为空。
  3. `src/core/red-receipt.ts`：`listTargetTestFiles` 在 `git status` 无脏测试文件（已提交 RED）时，优先提取 `--test` 命令中显式指定且存在的测试文件路径，避免拉入无关历史测试文件；无显式测试路径时仍回退全量扫描。
- **Out of Scope**: 不修改单仓既有接口签名、不减弱既有活规范契约保护与 RED 守恒校验。
