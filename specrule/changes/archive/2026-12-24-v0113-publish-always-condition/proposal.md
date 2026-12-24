# 变更提案：v0113-publish-always-condition

## 目标与范围
修复 Release #54 暴露出的 GitHub Actions 表达式求值语义缺陷：
1. 当上游 `needs` 作业（`verify-macos`）为 `cancelled` 时，GitHub Actions 会令下游作业的 `!cancelled()` 返回 `false`，导致 `publish` 仍被 `skipped`；将 `publish.if` 更正为 `always() && needs.verify.result == 'success' && (needs.verify-macos.result == 'success' || needs.verify-macos.result == 'cancelled')`；
2. 为防止 `always()` 误放行人工短时取消，`publish` 首步 `macos_gate` 增加队列时长门槛（`completed_at - created_at >= 600_000` 毫秒，即 10 分钟以上平台排队超时才认定 `STARVED_CONFIRMED`；短时人工取消或非法时间戳一律 `FAIL_CLOSED`）；
3. 同步全仓版本锁至 `0.11.3`。
