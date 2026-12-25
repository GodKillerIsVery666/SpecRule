# Proposal: Wave 0 Conservation, Black-Box CLI Probe & MCP Symlink Parity

## Intent
修复 `v0130-cross-host-mcp-server` 狗粮自测与 v108-mcp 圆桌实锤暴露的 4 处确定性误报/对称缺口（独立可二分提交 `local/ckpt-c-r0`，不改动既有冻结门面与严格防篡改底线）。

## Scope
- `src/core/red-receipt/local-scope.ts` + `conservation.ts`：过滤保留关键字与正则标志，精准放行新增测试块内数组解构与真正块局部 `for (let ...)`/顶层 `let`，保持对外部共享状态篡改 100% 拦截。
- `src/core/probe-runner/import-guard.ts`：识别真实调用 `package.json#bin` 可执行入口的 `child_process` 黑盒 CLI 探针，同时拒收注释/字符串伪造与非仓内命令。
- `src/core/mcp/executor.ts`：补齐主 Git 分支 `specrule/config.yaml` 软链/越界 fail-closed 对称校验。
