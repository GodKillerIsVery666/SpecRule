# 变更提案：修复 worktree merge 后审查定级降级与分片元数据残留

- **变更 ID**: `fix-v060-worktree-review-baseline` | **模式**: `full`

## 目标与范围（Why & Scope）
- **In Scope**:
  - 在 `specrule worktree merge` 合入提交前后记录精确合并提交区间 `mergedCommits: [{ baseSha, mergeSha, branch, slice, mergedAt }]` 至 `.specrule.yaml`（`--clean` 永不删除），避免 `git diff HEAD` 为空导致审查降级与 `spec-index` 漏绑；
  - 将 `mergedCommits` 接入 `review-planner.ts`、`traceability.ts`（Diff-to-Test）与 `spec-index.ts`（`updateSpecIndex`），确保高危路径走 worktree 合并后仍严格触发 `STRICT` 探针门禁且隔离无关主分支提交；
  - 修复多 `--slice` 依次合入时旧分支复活已清理 `worktreeSlices` 条目的元数据残留，并在 `skills/specrule-worktree/SKILL.md` 明确单人小改不强拆 worktree。
- **Out of Scope**: 不新增 CLI 子命令、不改变单分支常规流程行为、不改动 `stores:` 契约。
