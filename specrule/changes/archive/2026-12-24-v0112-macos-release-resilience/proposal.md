# 变更提案：v0112-macos-release-resilience

## 目标与范围
落实四模型圆桌 `v86` 共识，彻底解除 GitHub 免费 `macos-latest` 队列 15m01s 零步骤取消对发版流水线的永久死锁，同时保持对真实 macOS 失败与中途超时/取消 100% fail-closed：
1. 保留受支持镜像 `macos-latest`（`macos-14` 已于 2026-11-02 退役），在 `.github/workflows/release.yml` 中拆出独立 `verify-macos` Job（`needs: wait-for-ci`、`ref: target_sha`、完整 9 项门禁），与 `verify`（`ubuntu-latest` + `windows-latest`）并行；
2. `publish` 设 `needs: [verify, verify-macos]`，首步执行权威 fail-closed GitHub API 核验（带 5s 退避重试查当前 `GITHUB_RUN_ATTEMPT` 的 `/jobs?per_page=100`）：仅当 Linux+Windows 全绿，且 `verify-macos` 精确唯一匹配并满足 `status === 'completed' && conclusion === 'cancelled' && !runner_name && steps.length === 0`（未分配到虚拟机）且未截断分页时才放行，并在 `release-notes.md` 诚实披露；任何真实 `failure`、中途超时/取消、非 200 或分页截断严格 `exit 1` 阻断；
3. 同步 `0.11.2` 全仓版本锁与 `v0103` / `docs-consistency` 契约守卫。
