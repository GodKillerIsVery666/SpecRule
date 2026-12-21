# 变更提案：v0.7.2 跨模型短板加固

- **变更 ID**: `fix-v072-cross-model-hardening` | **模式**: `full`

## 目标与范围（Why & Scope）
- **In Scope**: 修复 `v0.7.2` 十二臂跨模型实测暴露的 4 项确定性引擎短板：(1) Node/Bun ESM 缺失命名导出 `SyntaxError` 误判 RED 无效；(2) 具体安全/数据损毁缺陷类 `--defer` 绕过 `REVIEW_DEFER_BLOCKING` 门禁；(3) 无 JUnit 依赖的纯 JDK `throw new AssertionError(...)` 触发 `0 assertions` 误拒及三处断言正则漂移；(4) `abandon` 遗留孤儿 worktree/分支及 `worktree remove <id>` 静默忽略活切片。
- **Out of Scope**: 不修改外部 Store 同步协议、不放行任意自定义短别名 helper（如 `assertEq`）、不放松 RED 守恒或 `strict` 盲探针硬门禁。

## 设计与关键决策（Design）
- `src/core/red-receipt.ts`: `classifyRedOutput` 逐行严格识别 ESM 缺导出 `SyntaxError` 归为 `weak`，`recordRedReceipt` 交叉校验 `(moduleSpecifier, originalExportName)` 阻断 `console` 伪造；共享统一断言正则并在脱敏视图中识别 `throw new (java.lang.)?AssertionError(`。
- `src/core/change-manager.ts`: `isBlockingDeferItem` 按子句与肯定并列切分，覆盖中英具体安全/数据损毁词表且永不剥离 `未修复/unfixed`；复用 `red-receipt.ts` 的 `countAssertionsInTestContent` 消除漂移；`abandonChange` 先检后清（dirty/未合并默认抛 `WORKTREE_ACTIVE`，`--force` 先 `fsync` 审计 SHA 再强删）。
- `src/core/worktree-manager.ts` & `src/commands/{worktree,abandon}.ts` & `src/cli.ts`: `worktree remove` 活切片默认 fail-closed 并新增 `--all-slices`；`abandon` 新增 `--force`；`src/core/errors.ts` 新增 `WORKTREE_ACTIVE`。
