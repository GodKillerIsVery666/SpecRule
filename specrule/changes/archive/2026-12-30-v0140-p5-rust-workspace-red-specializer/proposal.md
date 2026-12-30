# 变更提案：Rust 虚拟工作区 RED 专项白名单与 `--no-fail-fast` 修复（F-008）

- **变更 ID**: `v0140-p5-rust-workspace-red-specializer` | **模式**: `full`

## 目标与范围（Why & Scope）
- **In Scope**: 修复超长程实战 `P5-A` 暴露的 `F-008`：`src/core/red-receipt/driver-specializers.ts` 的 `specializeRustRed` 在 Rust 虚拟工作区省略 `-p` 时支持从 `listSafeCargoWorkspaceMembers` 校验 `--test <stem>`/`--test=<stem>`，放行只读 `--no-fail-fast`（位于 `--` 之前且不计入目标数），并采用两遍 `-p`/`--package` 预扫描消除参数顺序绕过及加固 `tests/` 软链隔离。
- **Out of Scope**: 不放行 `--workspace` 或其他构建参数，不改变非 Rust 驱动与 `src/index.ts` 导出。

## 设计与关键决策（Design）
- 在 `specializeRustRed` 复用 `listSafeCargoWorkspaceMembers`，先预扫 `--` 前的 `-p`/`--package` 确定唯一作用域；存在 `-p` 时严格只检查该包，未传 `-p` 时检查 `[canonicalRoot, ...workspaceMemberDirs]`；`checkIntegrationTestInDir` 逐段 `lstatSync` 校验 `tests/`、子目录与 `.rs` 文件均非软链且受限于 `canonicalRoot`。
