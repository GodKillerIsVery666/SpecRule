# Delta Specification: spec-engine

## ADDED Requirements

### Requirement: 零依赖跨宿主 MCP Server（`specrule mcp`）与 `stdout` 双重硬隔离
系统 MUST 提供纯 Node 零新增依赖的 `specrule mcp [--root <dir>] [--read-only] [--print-config [tool]]` 子命令，以及 `specrule new --json` 结构化输出；MCP stdio 通道 `stdout` MUST 仅输出合法 JSON-RPC 2.0 帧，支持 NDJSON（`\n`/`\r\n`）与 `Content-Length` 双分帧、单帧体量上限防 OOM、legacy `initialize` 与 `2026-07-28` 无状态直调双协议兼容，并将协议错误与工具业务错误严格分离。

#### Scenario [S1]: 双分帧、双代协议握手、UTF-8 拼包、超大帧防护与 `stdout` 零污染
- **WHEN** 通过真实子进程启动 `node bin/specrule.js mcp --root <repo>` 并分别发送 NDJSON（含 `\r\n`、多字节中文 UTF-8 分片）与 `Content-Length` 帧，执行 `initialize` / `notifications/initialized` / `ping` / `tools/list` / 无握手直调 / 畸形 JSON / 未知方法 / 超出 `SPECRULE_MCP_MAX_FRAME` 的超大帧
- **THEN** `stdout` 每一帧均按对应分帧协议输出合法 JSON-RPC 2.0（诊断日志仅走 `stderr`），畸形 JSON 返回 `-32700` 后进程存活，未知方法返回 `-32601`，超大帧返回 `-32600` 无 OOM，未知通知静默无回包

#### Scenario [S2]: 最小 8 工具集、5 个只读工具执行与 `--read-only` 双端裁剪
- **WHEN** 在标准模式与 `--read-only` 模式下调用 `tools/list` 及 5 个只读工具（`specrule_context`、`specrule_status`、`specrule_handoff`、`specrule_doctor`、`specrule_validate`）
- **THEN** 标准模式暴露 8 个工具、`--read-only` 模式仅暴露 5 个只读工具并拒绝写工具调用；只读工具在已初始化仓库返回结构化 JSON，在未初始化仓库返回 `isError: true` 与稳定错误码且绝不泄漏堆栈或仓外绝对路径

#### Scenario [S3]: `new --json` 与受治理写/门禁工具通过隔离子进程 100% 复用 CLI 门禁
- **WHEN** 通过 MCP 调用 `specrule_new`、`specrule_verify`（含 `red: true`）与 `specrule_finish`（即使父环境注入 `SPECRULE_HUMAN_APPROVAL=1`）
- **THEN** `new --json` 输出合法 JSON；写/门禁工具经异步 `execFile` 调用本机 CLI 且剥离危险环境变量，未录 RED/未过验证的 `specrule_finish` 必以 `isError: true` 及稳定 SpecRule 错误码拦截，绝不绕过任何既有门禁

### Requirement: MCP 特权禁参红线、`cwd` 沙箱锚定、写队列串行化与只读配置生成
MCP 工具层 MUST 对特权豁免参数实行 schema 与运行时双重硬拦截、将 `cwd` 严格锚定在 `projectRoot` 或实时已登记的同仓 sibling worktree 内、对写工具实行进程内 FIFO 串行排队并支持取消中断，且 `--print-config` MUST 保持纯只读零落盘。

#### Scenario [S4]: 特权豁免与命令注入参数双重硬拦截（零副作用）
- **WHEN** `tools/call` 传入任何禁参字段（`trust`、`allowNoRed`、`overrideTier`、`adjudicateProbe`、`allowDegraded`、`deferApproved`、`force`、`fix`、`test`、`lint`、`build`、`cmd`、`out`、`extraArgs` 或未知字段）或在标量字段中注入 `--trust`/`--force` 等标志
- **THEN** 请求在派发子进程前被拦截并返回 `-32602`（含 `E_FLAG_FORBIDDEN`），工作区零文件变更

#### Scenario [S5]: `cwd` 路径穿越与符号链接逃逸全拦截，同时放行合法子目录与已登记 sibling worktree
- **WHEN** 调用 MCP 工具并传入 `cwd` 指向 `../`、仓外绝对路径或指向仓外的符号链接/联结，对比合法相对子目录与 `git worktree list` 实时已登记的同仓 sibling worktree
- **THEN** 所有越界与符号链接逃逸均被拒绝（`E_CWD_ESCALATE`），合法子目录与已登记 sibling worktree 正常放行

#### Scenario [S6]: 并发写工具 FIFO 串行排队与 `notifications/cancelled` 取消支持
- **WHEN** 在同一 MCP 会话中并发发送两条 `specrule_new` 写请求，以及对在途请求发送 `notifications/cancelled`
- **THEN** 两条并发写请求经进程内 FIFO 队列有序完成且不破坏目录状态，取消通知不造成挂死或损坏后续帧

#### Scenario [S7]: `specrule mcp --print-config` 覆盖多宿主只读配置生成且零落盘
- **WHEN** 在已初始化仓库针对 `cursor`/`claude`/`codex`/`trae`/`windsurf`/`copilot`/`qoder`/`generic` 运行 `specrule mcp --print-config <tool>`，以及在未初始化仓库运行
- **THEN** 已初始化仓库按宿主格式（JSON/TOML/CLI 命令）输出含绝对路径、`--root` 与 `--read-only` 提示的只读片段且零文件写入；未初始化仓库返回非零退出码

### Invariant: `specrule mcp` MUST 严禁引入新运行时依赖、严禁修改 `src/index.ts` 冻结门面导出、严禁向 `stdout` 输出任何非 JSON-RPC 帧字节、严禁通过 MCP 暴露或透传任何特权豁免/命令注入开关或放行 `projectRoot`/已登记 worktree 之外的 `cwd` 路径。
