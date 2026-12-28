# 变更提案：v0131-w6-handoff-snapshot-worktree-update-hardening

## 背景与目标（增量）
针对波次六轨道 6A 红队实测暴露的 6 组深水引擎缺陷进行增量加固：封堵 `handoff` 受保护路径覆盖与 ANSI/控制字符注入；补齐 `managed-block` 的 CommonMark 缩进代码块/`darwin` 路径边界与 `update` 在存储同步失败时的真实状态输出；补齐复审快照对符号链接/目录联接与跨行拆分高危注入的检测；阻断 `worktree` 根联接逃逸与分离头（detached HEAD）合并清理丢提交；收紧 `verifier` 证据行精确匹配与目录非可执行校验；使基线重锚同步作废陈旧验证与审查凭证。

## 影响范围
- `src/core/handoff.ts`、`src/core/managed-block.ts`、`src/commands/update.ts`
- `src/core/change-manager/review-snapshot.ts`、`src/core/change-manager/review-refresh.ts`、`src/core/change-manager/types.ts`
- `src/core/worktree-manager/lifecycle.ts`、`src/core/verifier.ts`、`src/core/git-commits-anchor.ts`
- 回归测试：`tests/v0131-w6-handoff-snapshot-worktree-update.test.ts`
