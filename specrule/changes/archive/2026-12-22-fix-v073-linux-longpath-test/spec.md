# Micro Spec: fix-v073-linux-longpath-test

## Goal
在 `tests/v073-cross-model-hardening.test.ts` 中按 `outer.length` 动态填充父目录，确保在 Ubuntu `/tmp`、macOS 与 Windows 上切片 worktree 最深路径恒超过 260 字符且初始仓库小于 248 字符。

#### Scenario [S3]: 跨平台超 260 字符深层 worktree 创建合并与幂等续清
- **WHEN** 在任意 `os.tmpdir()` 长度下运行 `[S3]`
- **THEN** 初始仓库 `< 248` 字符且切片 worktree 最深路径恒 `> 260` 字符，全链路创建、合并清理与幂等重试通过

#### Scenario [S4]: 脏主树、脏切片与外部 symlink 负向边界继续拦截
- **WHEN** 主树有未提交文件、切片工作树有未提交改动或路径被外部 symlink 劫持
- **THEN** 全部被拒绝且不误删外部目录

### Invariant: 跨平台长路径单测绝不因宿主 `os.tmpdir()` 长度差异在不同操作系统上出现假性失败。
