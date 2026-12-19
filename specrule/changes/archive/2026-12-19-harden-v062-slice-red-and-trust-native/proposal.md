# 变更提案：v0.6.2 切片 RED 路径精确守卫与原生 realpath 信任键规范化

- **变更 ID**: `harden-v062-slice-red-and-trust-native` | **模式**: `full`

## 目标与范围（Why & Scope）
- **In Scope**:
  - 升级 `src/core/red-receipt.ts` 的切片 RED 守卫：改为通过 `git rev-parse --git-common-dir` / `--show-toplevel` / `--show-prefix` 定位主工作树 `.specrule.yaml`，仅以当前工作区根路径 `realpath` 是否命中 `worktreeSlices[*].worktree` 判定切片工作树——天然覆盖切片内 `detached HEAD` 与 Monorepo 子目录，同时对主工作树（含任意分支名）与普通开发者 linked worktree 零误伤；
  - 升级 `src/core/trust.ts` 的 `normalizeRepoKey`：采用 `fs.realpathSync.native`（保留失败回退与仅 `win32` 小写）替代 JS 版 `fs.realpathSync`，使 macOS 默认大小写不敏感 APFS 卷自动对齐磁盘真实规范大小写，同时在 Linux 与 macOS 大小写敏感 APFS 卷上保持 100% 大小写隔离、杜绝跨仓信任键碰撞；
  - 同步版本至 `0.6.2`（`package.json`、`.claude-plugin/plugin.json`、`.claude-plugin/marketplace.json`、`CHANGELOG.md`）。
- **Out of Scope**: 不改 Python `unittest` 裸函数 exit 5 契约；不改 C#/Java/C++ 半自动探针边界；不在 `darwin` 做无条件 `toLowerCase()`。
