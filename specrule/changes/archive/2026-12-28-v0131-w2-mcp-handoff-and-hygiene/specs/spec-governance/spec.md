# spec-governance 增量规范（Delta Spec）

> 增量引用模式：仅记录相对 `specrule/specs/spec-governance/spec.md` 的新增/修改条款与场景。

## ADDED Requirements

### Requirement: MCP 不可自愈终态交接协议（W2-UX-01）
`specrule mcp` 必须死守盲探针隔离（不暴露 `specrule_probe`），并在 `PROBE_EVIDENCE_REQUIRED`、`NO_VERIFY_COMMANDS`、信任门禁及缺 `testCommand` 的 `RED_RECEIPT_INVALID` 等无法通过纯 MCP 重试解决的阻断错误中返回结构化交接元数据（`mcpActionable: false`，探针门另带 `mcpNoProbeExecution: true`）与明确的禁止重试/终端交接 `next` 指引；`QUICK_ESCALATION_REQUIRED` 与 `QUICK_BOUNDARY_CHECK_REQUIRED` 必须返回清晰的 MCP 专属后续指引；`specrule_finish` 工具描述必须明示 STRICT 探针需由终端或独立盲审子代理执行。

#### Scenario [S1]: 纯 MCP 命中 STRICT 盲探针门禁与同族阻断码时返回清晰终态交接
- **WHEN** `specrule_finish` 或 `extractCliNextStep` / MCP 写执行器收到 `PROBE_EVIDENCE_REQUIRED`、`QUICK_ESCALATION_REQUIRED`、`QUICK_BOUNDARY_CHECK_REQUIRED`、`NO_VERIFY_COMMANDS` 或无 `testCommand` 的 `RED_RECEIPT_INVALID`
- **THEN** `PROBE_EVIDENCE_REQUIRED` 返回 `mcpActionable: false`、`mcpNoProbeExecution: true` 且 `next`/`message` 明确告知切勿重试 `specrule_finish`，须交由终端或独立盲审子代理运行 `specrule probe <id>`；其他阻断码返回精准 MCP 下一步指引且 `specrule_finish` 工具描述明示 MCP 不执行探针

#### Scenario [S2]: 非阻断常规错误不被误标为不可自愈
- **WHEN** `VERIFY_COMMAND_FAILED` 或 `SPEC_VALIDATION_FAILED` 等可在 MCP 内修复后重试的错误发生
- **THEN** 响应不得设置 `mcpActionable: false` 或 `mcpNoProbeExecution: true`，保持正常可自愈重试指引

### Requirement: 活规范索引关键词去噪与失效路径驱逐（W2-BUG-01）
`extractInvariantsAndKeywords` 与 `updateSpecIndex` 必须过滤通用英语停用词、泛化代码目录词及常见文件扩展名（同时保留 `jwt`/`tax`/`api` 等有效 3 字母领域词），并从 `keywords` 中驱逐已不存在于磁盘且已移入 `aliases` 的旧生产文件路径。

#### Scenario [S3]: 索引重命名后关键词干净且不残留停用词与已删旧路径
- **WHEN** 能力域规范标题与正文包含 `Subtotal and Tax`、`` `src/discount.mjs` ``（已重命名为 `src/promo-engine.mjs`）及 `jwt`/`api` 领域词并执行 `updateSpecIndex`
- **THEN** `spec-index.json` 的 `keywords` 不包含 `and`/`core`/`src`/`mjs` 及已删除的 `src/discount.mjs`（旧路径仅保留在 `aliases`），且保留 `jwt`/`tax`/`api`/`subtotal` 等有效域词

### Requirement: Rust 探针导入守卫、Manifest Preamble 与 macOS 大小写加固（W1 遗留 3 LOW）
`probeReferencesProdCode` 必须拦截 `::` 前后含空白或换行的嵌套伪路径（如 `fake_crate:: core_lib::check()`）同时保留根路径 `::core_lib::check()`；`hasRustPackageManifest` 必须仅在 TOML 根 preamble 或独立 `[package]` 段下识别包声明；`rust-probe` 的 `tests` 目录识别在 `win32` 与 `darwin` 均按大小写不敏感匹配。

#### Scenario [S4]: 空白嵌套 Rust 路径与 `[workspace.metadata]` 伪造包声明被拒绝而合法根路径放行
- **WHEN** 校验包含 `fake_crate:: core_lib::check()`、`fake_crate\n  ::core_lib::check()` 的探针以及在 `[workspace.metadata]` 下写有 `package.name = "decoy"` 的 `Cargo.toml`
- **THEN** 两者均被拒绝（返回 `false`），而合法根路径 `::core_lib::check()`、`foo( :: core_lib::check() )` 与顶层 preamble `package.name = "real"` 正常通过

### Invariant: `specrule mcp` 绝不暴露 `specrule_probe` 工具或绕过参数；关键词去噪不得误杀有效领域词或改变 `aliases` 既有重命名追溯语义。
