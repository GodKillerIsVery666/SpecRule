# Proposal: v0.13.0 Round-2 Crucible Fixes

- **Change ID**: `v0130-c2-round2-crucible-fixes` | **Mode**: `full`
- **In Scope**: 修复第 2 轮实战（战场 4/5/6）暴露的 3 类真实缺口：① 活规范雷达（`querySpecContext` / `collectActiveGuardrailSummaries` / `renderTopInvariantsBanner`）提前命中只读共享库与本地活规范的作用域/全局护栏；② MCP `executor.ts` 与 `close-phase.ts` 精确展开 Gate B 测试/校验失败、超时及 `QUICK_ESCALATION_REQUIRED` 诊断并提升顶层 `next`；③ Windows 下 `specrule mcp --print-config claude` 路径统一使用 POSIX `/` 避免双反斜杠。
- **Out of Scope**: 不改 12 个冻结门面、不改既有护栏强制拦截策略、不新增外部依赖。
- **Living Specs**: 仅作为 `specrule/specs/spec-engine/spec.md` 增量，严守既有护栏零误报、只读 Store 零写入与 fail-closed 不变量。
