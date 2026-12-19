# 变更提案：统一 Monorepo 子目录 Git 路径归一并修复 M1-M5 缺陷

- **变更 ID**: `fix-v062-monorepo-subdir-paths` | **模式**: `full`

## 目标与范围（Why & Scope）
- **In Scope**: 在 `src/core/git-commits.ts` 引入统一 `resolveGitProjectContext(projectRoot)`、`toProjectRelPath` 及 `-z` NUL 解析器，全面修复同根 Monorepo 子目录（如 `packages/ledger/`）中 `worktree-manager`、`review-planner`、`traceability`、`red-receipt`、`spec-index` 的 M1–M5 路径失配缺陷，并补齐相对 `worktree` 解析、联动工作树主元数据损坏 fail-closed、`archiveChange` 僵尸切片清理与 `CHANGELOG.md` 说明。
- **Out of Scope**: 不改变单仓根目录默认行为、不新增 CLI 子命令、不对 `git ls-files` 已有相对路径二次去前缀。

## 设计与关键决策（Design）
- `resolveGitProjectContext` 统一用 `git rev-parse --is-inside-work-tree --show-toplevel --show-prefix` 计算 `repoRoot`（含 native realpath 规范化）与 `relPrefix`；所有来自 `git diff` / `git status` 的仓根相对路径统一经 `toProjectRelPath` 转换，同级包（`null`）在 `review-planner` 中保留仓根路径参与风险审计（仅排除 `specrule/` 与适配器点目录），在 `traceability`/`red-receipt`/`spec-index` 中限定子项目作用域，且 `git show` 始终使用原始 `gitPath`。
- 遵守既有活规范不变量：绝不减弱单仓或跨包 `STRICT` 风险审查，不误伤 `src/dist/*`，不破坏已有单测与契约测试防删保护。
