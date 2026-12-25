# Proposal: Wave 1 Crucible Battlegrounds 1-3 Fixes

## Intent
闭环赛道 C 三个深水区实战战场（MCP 跨宿主互操作、Java 17 + Python 3.14 异构仓、`quota-gateway` 18 归档长演化）实锤暴露的 4 项真实缺陷（独立可二分提交 `local/ckpt-c-r1`）。

## Scope
- `src/commands/finish/strict-and-archive.ts` + `src/core/mcp/executor.ts`：STRICT 阻断 JSON 补齐顶层 `code: 'PROBE_EVIDENCE_REQUIRED'`，MCP 写工具错误解包优先读取顶层 `parsed.code`/`strictProbeRequired`/`escalated`/`reasons` 而非截断原始 JSON。
- `src/core/review-planner/risk-rules.ts`：`NON_PRODUCTION_PATTERNS` 排除 `__pycache__/`、`.pytest_cache/` 及 `*.pyc`/`*.pyo`/`*.class` 编译字节码产物。
- `src/core/traceability/scenario-scan.ts`：识别 Python `def test_*:` 函数体首部缩进 `# [Sn]` / `@spec Sn` 注释（止于首条可执行语句与缩进回退）。
- `src/core/red-receipt/assertion-scan.ts`：`assert` 语句模式支持 `{ assert` / `; assert` / `} assert`（覆盖 Java 单行测试与 post-catch 断言）。
