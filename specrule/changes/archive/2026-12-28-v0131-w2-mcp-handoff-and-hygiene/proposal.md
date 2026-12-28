# 变更提案：波次二 MCP 终态交接协议、活规范关键词清理与 W1 遗留加固

- **变更 ID**: `v0131-w2-mcp-handoff-and-hygiene` | **模式**: `full`
- **范围（Delta）**：在既有 `spec-governance` / `probe-runners` 契约之上收口 Wave 2 养蛊暴露的 `W2-UX-01`（纯 MCP 遇到 `PROBE_EVIDENCE_REQUIRED` 等 CLI-only 门禁时显式声明 `mcpActionable: false` 与禁止重试交接，死守盲探针隔离）、`W2-BUG-01`（`spec-index.json` 过滤停用词/扩展名并驱逐已移入 `aliases` 的失效路径），以及 Wave 1 氦复核遗留的 3 项 LOW（`import-guard.ts` `::` 后空白绕过、`mount-helpers.ts` TOML preamble 限制、`rust-probe.ts` `darwin` `tests` 大小写一致）。
- **不做**：绝不向 MCP 暴露 `specrule_probe`；不改变现有 CLI 退出码、不变量或对外契约。
