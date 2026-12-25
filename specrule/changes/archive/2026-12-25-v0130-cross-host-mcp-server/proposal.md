# 变更提案：v0130-cross-host-mcp-server

## 目标与范围（落实 v107 四模型架构圆桌全票决议）
为 SpecRule 新增零外部依赖的跨宿主标准 MCP Server（`specrule mcp`），让 Cursor / Codex / Trae / Copilot / Qoder / Windsurf 等 L0 宿主通过标准 stdio JSON-RPC 2.0 协议接入 SpecRule 确定性上下文雷达与受治理的 SDD×TDD 门禁：
1. **零新增依赖与冻结门面零破坏**：纯 Node 实现落于 `src/core/mcp/{framing,security,tools,executor,server}.ts` 与 `src/commands/mcp.ts`，仅从 `src/cli.ts` 懒加载，不改动 `package.json` 依赖与 `src/index.ts` 12 个冻结门面。
2. **前置补齐 `new --json`**：`src/commands/new.ts` 与 `src/cli.ts` 支持 `--json` 结构化输出，避免 MCP 层正则解析 ANSI 文本。
3. **双轨执行 + `stdout` 双重硬隔离**：5 个只读工具直调 core（入口捕获 `realStdout` 并重定向全局 `stdout`/`console` 至 `stderr`），3 个写/门禁工具经异步 `execFile(node, [bin/specrule.js, ..., '--json'])`（`stdio:['ignore','pipe','pipe']`，剥离 `NODE_OPTIONS`/`NODE_PATH`/`SPECRULE_HUMAN_APPROVAL`），100% 复用既有门禁与非 TTY fail-closed。
4. **双代协议 + 双分帧 + 严格安全红线**：支持 legacy `initialize` 与 `2026-07-28` 无状态直调、NDJSON 与 `Content-Length` 双分帧、`--read-only` 裁剪、`additionalProperties:false` + 运行时双拦截特权禁参、`cwd` 严格锚定 `rootReal`/已登记 sibling worktree、写工具 FIFO 串行排队与只读 `--print-config`。
5. **文档一致性同步**：更新 `ARCHITECTURE.md` / `README.md` / `README_en.md` 子命令计数（25 → 26）。
