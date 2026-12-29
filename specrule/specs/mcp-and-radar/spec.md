# Specification: mcp-and-radar

<!-- specrule-contracts: tests/v0130-c1-crucible-battle-fixes.test.ts, tests/v0130-mcp-server.test.ts, tests/v0130-round2-crucible-fixes.test.ts, tests/v0131-p2-hardening.test.ts, tests/v0131-w7-longrun-perf-precision-polyglot.test.ts, tests/v0131-w8-longrun-ux-precision.test.ts -->

## Requirements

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

### Requirement: MCP Structured Gate Error Code & Concise Message Unwrapping
`specrule finish --json` 在 STRICT 探针阻断时 MUST 输出顶层 `code: "PROBE_EVIDENCE_REQUIRED"`，且 `McpToolExecutor` MUST 优先透传子进程顶层 `code`（如 `QUICK_BOUNDARY_CHECK_REQUIRED`、`QUICK_ESCALATION_REQUIRED`、`PROBE_EVIDENCE_REQUIRED`）与简洁可读的 `reasons`/`next` 摘要，MUST NOT 退化为 `E_CHILD_FAILED` 或把截断的原始 JSON 塞进 `message`。

#### Scenario [S1]: MCP 精准透传顶层门禁错误码与简洁摘要
- **WHEN** `specrule_finish` 触发 `QUICK_BOUNDARY_CHECK_REQUIRED`、`QUICK_ESCALATION_REQUIRED` 或 `PROBE_EVIDENCE_REQUIRED`（含前置 `MISSING_SCENARIO` 告警）
- **THEN** MCP `structuredContent.code` 精确等于对应门禁码且 `message` 为简洁人类可读摘要（不以原始 `{` JSON 块开头）

### Requirement: Compiled Bytecode Exclusion in Production File Classification
`isProductionSourcePath` MUST 过滤 `__pycache__/`、`.pytest_cache/` 以及 `.pyc`/`.pyo`/`.class`/`.o`/`.pdb` 等编译字节码产物，防止运行时生成的临时字节码污染 `changedProdFiles` 与风险档判定。

#### Scenario [S2]: Python 与 Java 字节码产物被排除出生产变更清单
- **WHEN** 仓库产生 `src/__pycache__/calc.cpython-314.pyc`、`out/Main.class` 与真实 `src/calc.py`
- **THEN** `isProductionSourcePath` 对字节码返回 `false`，对真实源码 `src/calc.py` 仍返回 `true`

### Requirement: Python Leading Indented Body Comment Scenario Traceability
`scanScenarioTraceability` MUST 识别 Python `def test_*:` 函数体内首条可执行语句前的缩进 `# [Sn]` / `@spec Sn` 注释，同时严禁误捕获函数体深处或后续相邻函数的注释。

#### Scenario [S3]: Python 方法体首部缩进注释追溯且不越界污染
- **WHEN** Python `def test_s1_case(self):` 首行缩进写 `# [S1]`（在首条可执行语句前）
- **THEN** `[S1]` 正确映射；写在函数体可执行语句之后或已跳出缩进的注释不被误关联到前一个函数

### Requirement: Inline & Post-Block `assert` Counting
`countAssertionsInTestContent` MUST 识别 Java/Python 单行 `{ assert ...; }`、分号后 `; assert ...` 与块后 `} assert ...` 断言语句，同时严禁误匹配普通标识符或注释/字符串中的 `assert`。

#### Scenario [S4]: Java 单行方法与 post-catch `assert` 准确计数且拒绝伪匹配
- **WHEN** Java 测试方法写 `static void test_s1() { assert ok; }` 或 `try { ... } catch (Exception e) { th = true; } assert th;`
- **THEN** `countAssertionsInTestContent` 准确计为 2；注释 `// assert x`、字符串 `"assert x"` 与变量名 `my_assert = 1` 计为 0

### Requirement: Guardrail-Scope Aware Living-Spec Radar
`querySpecContext`、`collectActiveGuardrailSummaries` 与 `renderTopInvariantsBanner` MUST 在仅凭正文反引号路径未命中的情况下，依据有效编译的 `specrule-forbid`/`specrule-require` 作用域 glob 及全局生产文件禁止规则提前推送命中规范与活跃护栏告警，同时保持对非生产路径与无关能力的零噪音隔离。

#### Scenario [S1]: Scoped guardrail in read-only org store surfaces proactively in context and banner
- **GIVEN** 只读外部共享库 `specrule/.stores/org/org-security/spec.md` 声明了 `<!-- specrule-forbid: /\beval\s*\(/ in packages/** | Org policy forbids eval() -->` 且正文未反引号列出 `packages/alpha/src/index.mjs`
- **WHEN** 对 `packages/alpha/src/index.mjs` 调用 `querySpecContext` 或 `renderTopInvariantsBanner`
- **THEN** 返回命中的 `store:org/org-security`（原因 `guardrail scope (packages/**)`）、其不变量与活跃护栏告警，且 `findUncoveredSpecWarnings` 仍忽略只读 Store

#### Scenario [S2]: Global forbid surfaces on production targets while isolating non-production and unmatched paths
- **GIVEN** 活规范或只读库存在全局无 `in <glob>` 的 `specrule-forbid` 规则以及限定在 `packages/**` 的作用域规则
- **WHEN** 分别查询生产路径 `apps/web/main.ts`、非生产路径 `README.md` 以及显式空集合且无目标路径的 `collectActiveGuardrailSummaries(root, new Set())`
- **THEN** `apps/web/main.ts` 仅收到全局 `forbid` 告警且不污染 `matchedSpecs`；`README.md` 与无目标路径的空集合调用均返回 0 条无关护栏

### Requirement: Actionable MCP Gate Diagnostics and Clean Print-Config
`McpToolExecutor` 与 `close-phase.ts` MUST 将 Gate B 校验失败、测试命令失败/超时、零命令配置以及 `QUICK_ESCALATION_REQUIRED` 转换为精确结构化错误码、包含关键失败摘要的 `message` 与顶层 `next` 指引，且 Windows 下 `specrule mcp --print-config claude` MUST 输出无双反斜杠 `\\` 的跨 Shell 洁净路径。

#### Scenario [S3]: MCP surfaces VERIFY_COMMAND_FAILED with sanitized outputTail and top-level next
- **GIVEN** 变更测试失败且测试输出包含形如 `ERR_USER_NOT_FOUND` 的业务断言错误
- **WHEN** 通过 MCP 调用 `specrule_verify` 或 `specrule_finish`
- **THEN** 返回 `code: "VERIFY_COMMAND_FAILED"`（绝不误抓测试输出中的 `USER_NOT_FOUND` 或退化为 `E_CHILD_FAILED`）、`message` 含命令标签/退出码与失败尾段，且顶层 `next` 非空可执行

#### Scenario [S4]: MCP surfaces SPEC_VALIDATION_FAILED and QUICK_ESCALATION_REQUIRED with top-level next
- **GIVEN** 变更规格存在校验错误，或 `quick` 变更触发高危路径升级（`exitCode: 4`）
- **WHEN** 通过 MCP 调用 `specrule_verify` 或 `specrule_finish`
- **THEN** 分别返回 `code: "SPEC_VALIDATION_FAILED"`（含错误条目摘要）与 `code: "QUICK_ESCALATION_REQUIRED"`（含升级原因与创建文件），且顶层 `next` 与 `PROBE_EVIDENCE_REQUIRED` 均直接暴露可执行下一步

#### Scenario [S5]: Print-config claude normalizes Windows backslashes while preserving shell quoting safety
- **GIVEN** 在 `renderHostConfigSnippet('claude', ...)` 传入含空格与中文的 Windows 风格路径及带 `$`/引号的路径
- **WHEN** 生成 `claude mcp add` 命令片段
- **THEN** Windows 路径片段转换为 `/`（无 `\\` 双反斜杠），且 `$`、反引号与双引号仍被安全转义

### Requirement: Symlink-Safe Effective Living-Spec Index Loading
`buildEffectiveEntries` MUST 仅以经 `readSafeLivingSpecMarkdown` 与非软链目录校验通过的活规范为基础合并 `spec-index.json` 历史索引，立即驱逐后续被替换为软链/目录联接、隐藏目录或非法路径键的缓存条目。

#### Scenario [S1]: Evict previously indexed living spec replaced by symlink or junction
- **GIVEN** 能力域 `sec-cap` 已通过正常流程写入 `specrule/spec-index.json`（含 `guardrailScopes` 与 `invariants`），随后 `specrule/specs/sec-cap` 被替换为指向仓外目录的目录联接/软链，或 `spec-index.json` 中混入 `.hidden` / `../escape` 非法键
- **WHEN** 调用 `buildEffectiveEntries` 或 `querySpecContext`
- **THEN** 仅返回合法非软链活规范，`sec-cap` 及其旧 `guardrailScopes`/不变量与非法键全部被驱逐（0 泄漏），合法同级活规范保持完整

### Requirement: Complete Bearer Padding Redaction and Command Label Scrubbing
`SECRET_TOKEN_RE` MUST 完整脱敏带尾部 `=`/`==` Base64 填充的 `Bearer` 令牌，且 `extractCliErrorMessage` MUST 对 `failedCmd.label` 执行脱敏清洗与长度封顶。

#### Scenario [S2]: Redact Bearer Base64 padding and scrub malicious failedCmd.label
- **GIVEN** 测试失败输出包含 `Bearer dG9rZW4xMjM0NTY3OA==`、`Bearer abcdefghijkl=` 等带填充令牌，且 `failedCmd.label` 含 ANSI 转义、宿主机路径、Bearer 令牌与超长换行内容
- **WHEN** 调用 `scrubCommandOutputForMcp`、`sanitizeErrorText` 或 `extractCliErrorMessage`
- **THEN** 所有 `Bearer` 令牌及尾部 `=`/`==` 被整体替换为 `<redacted>`（无残留 `=`），且输出中的 `label` 不含 ANSI/控制符、宿主机路径、凭据或换行且长度 `<= 64` 码点

### Requirement: JS/TS 正则字面量断言扫描零吞没
`stripStringsForAssertionScan` 与 `countAssertionsInTestContent` / `extractAssertionTokens` 在处理 JS/TS 测试文件时 MUST 正确识别并跳过正则字面量（`/pattern/flags`，含字符类 `[...]` 与转义），避免正则内的奇数个反引号/单双引号打开未闭合字符串而吞没后续全部 `expect(` 断言，同时不得将正则内部的 `/expect\(/` 误计为真实断言。

#### Scenario [S1]: 正则字面量含奇数反引号/引号不吞没后续断言且不误计正则内伪断言
- **GIVEN** 一份 JS/TS 测试源码在首个用例中包含 `expect(md).toMatch(/``[^`]*`[^`]*``/)`、`expect(s).toMatch(/['"`]/)` 与 `const re = /expect\(1\)/`
- **WHEN** 调用 `countAssertionsInTestContent` 与 `extractAssertionTokens`
- **THEN** 后续全部真实 `expect(...)` 断言均被完整计数与提取（零吞没），且 `/expect\(1\)/` 不被误计为断言；除法表达式 `a / b` 仍正常扫描

### Requirement: 多语言仓盲探针按栈匹配运行器，杜绝异构 probeCommand 劫持死锁
在同时包含编译型语言（如 Rust/Java/C#/Go/C++）与脚本语言（JS/TS 或 Python）的多语言仓中，当 `specrule/config.yaml` 配置了编译型 `verification.probeCommand`（例如 `cargo test -p limiter-core`）时，JS/TS 与 Python 盲探针 MUST 忽略异构栈的 `probeCommand` 并自动走原生确定性运行器（Vitest / `node --test` / `pytest` / `unittest`），绝不得用 `cargo test` 劫持 `.test.ts` 探针或陷入非交互 `--trust` 死锁。

#### Scenario [S2]: 多语言 Rust+TS 仓执行 TS 盲探针忽略未授权的 cargo probeCommand
- **GIVEN** 仓库配置了 `verification.probeCommand: "cargo test -p limiter-core --no-fail-fast"` 且未信任该命令
- **WHEN** 针对 `.probes/__sr_probe_adversarial.test.ts` 或 `.probes/__sr_probe_adversarial.py` 调用 `detectProbeRunnerCommand`
- **THEN** 自动忽略异构 `cargo test` 并返回 JS/TS（Vitest / `node --test`）或 Python（`pytest` / `unittest`）原生运行计划，而不抛 `VERIFY_COMMANDS_UNTRUSTED`；而若配置了同栈 `npx vitest run ...` 且未信任则仍正常 fail-closed 拦截

### Requirement: 活规范基线护栏批量读取零 O(N) 子进程风暴
`checkForbidGuardrails` 读取 Git 基线提交中的活规范时 MUST 使用单次 `git cat-file --batch` 批量拉取全部 `specrule/specs/*/spec.md` 对象（按 UTF-8 字节长度精确解析，零中文/多字节偏移错位），在多域大仓下消除 `O(N)` 循环 `git show` 性能瓶颈，且 100% 保持既有 `GUARDRAIL_VIOLATION` 与 `FORBID_RULE_TAMPER` 语义。

#### Scenario [S3]: 多域含中文活规范通过单次批量拉取保持完整防篡改与违例检测
- **GIVEN** 仓库包含 10 个以上含中文字符与 `specrule-forbid` 护栏的活规范（其中部分在工作区被删除或违例触发）
- **WHEN** 调用 `checkForbidGuardrails`
- **THEN** 准确检出中文活规范上的 `FORBID_RULE_TAMPER` 与生产代码违例 `GUARDRAIL_VIOLATION`，无乱码截断，且干净代码零误报

### Requirement: SessionStart 钩子优先注入活跃变更关联域与共享目录雷达降噪
`hooks/session-start.mjs` 在超过 4 个活规范的大仓中 MUST 优先注入当前活跃变更关联能力域的不变量，确保大仓不再遗漏正在修改的域；`spec-index` 在查询已被某活规范 `exact path` 或 `renamed alias` 精确声明的具体文件时 MUST 抑制其他无关兄弟域通过共享父目录 `dirPrefixes` 产生的误命中噪音（仍保留未归属新文件兜底、目录查询、符号引用与护栏作用域匹配）。

#### Scenario [S4]: 大仓 SessionStart 卡片优先展示第 10+ 号活跃变更所属能力域不变量
- **GIVEN** 仓库拥有 12 个活规范（`domain-01`..`domain-12`），且存在活跃变更正在修改 `domain-12`（通过 delta `specs/domain-12/` 或 `spec.md` 提及路径）
- **WHEN** 执行 `hooks/session-start.mjs --plain`
- **THEN** 输出卡片中 MUST 包含 `[domain-12]` 的不变量，且整体卡片仍保持紧凑（不全部倾倒 12 个域）

#### Scenario [S5]: 共享目录下查询精确归属文件不再被无关兄弟域 dirPrefixes 刷屏
- **GIVEN** `packages/admin-api/src/` 下 `auth.ts` 归属 `auth-security`、`reporting.ts` 归属 `billing-reporting`、`billing-service.ts` 归属 `quota-billing`
- **WHEN** 调用 `querySpecContext(repo, ['packages/admin-api/src/reporting.ts'])` 与 `querySpecContext(repo, ['packages/admin-api/src/brand-new.ts'])`
- **THEN** 查询精确归属的 `reporting.ts` 仅命中 `billing-reporting`（不再被 `auth-security` 等无关兄弟域通过 `directory prefix` 污染），而查询未归属新文件 `brand-new.ts` 仍正常通过 `dirPrefixes` 兜底命中

### Requirement: 差异行数统计免疫纯行尾 CRLF/LF 震荡
`workspace-diff` 统计已跟踪文件的变更行数时 MUST 传入 `--ignore-cr-at-eol`，防止 Windows 下仅发生 CRLF↔LF 行尾转换把少量改动放大为数百行变更并误触发 `STRICT` 级审查，同时不得忽略任何真实内容改动或行首缩进变动。

#### Scenario [S6]: 纯 CRLF↔LF 行尾翻转叠加 2 行业务修改不触发整文件行数暴涨
- **GIVEN** 一份已提交的 260 行 LF 生产文件在工作区被重写为 CRLF 并仅修改了其中 2 行非高危代码
- **WHEN** 调用 `inspectWorkspaceChanges` / `computeReviewPlan`
- **THEN** 统计的变更行数仅反映真实修改的少量行（远小于 500 行 `STRICT` 阈值），而真实新增高危内容仍正常检出

### Requirement: Monorepo 规范雷达去噪与跨域召回守恒
`spec-index` 关键词提取与匹配 MUST 过滤 Monorepo 容器目录词（`packages`/`crates`/`apps`/`pkg`/`cmd`/`internal`/`workspace`/`libs` 等），对反引号内的文件路径仅提取完整路径与文件主干（文件主干为通用名如 `index`/`mod`/`main` 时保留最近非通用父目录，同时排除无协议 MIME 串如 `application/json`），且对已有精确归属的具体目标文件仅以文件主干与完整路径参与弱关键词匹配，不得阻断跨域契约引用、符号引用与护栏作用域。

#### Scenario [S1]: Monorepo 共享目录不污染无关活规范且保留跨域契约召回
- **GIVEN** 多个活规范分别引用 `packages/admin-api/src/auth.ts`、`packages/admin-api/src/reporting.ts`、`packages/auth/src/index.ts` 与 `application/json`
- **WHEN** 重建索引并对 `packages/admin-api/src/reporting.ts` 执行 `querySpecContext` 与 `findUncoveredSpecWarnings`
- **THEN** 仅命中真实归属活规范及显式跨域引用者（不因 `packages`/`crates`/`admin`/`api` 误命中无关活规范），混合查询 `[owned, unowned]` 与 `packages/auth/src/index.ts` 的 `auth` 语义均完整保留

### Requirement: TDD RED 既有顶层测试垫片的多重集无损放行
`recordRedReceipt` 与 `verifyRedReceiptAtGreen` MUST 在 `outsideSkeleton` 保持一致的前提下，按多重集（`reason + statement` 计数）且经 `outsideSkeleton` 交叉验证放行 RED 阶段即已存在的合法顶层测试垫片（如 `const test = nodeTest as EachShim; test.each = ...`），同时 100% 拦截 GREEN 阶段新增、复制或改写的顶层遮蔽/重绑定/猴子补丁，以及篡改收据或旧版无基线收据。

#### Scenario [S2]: 既有 `test.each` 垫片追加测试通过且新增/复制/篡改遮蔽全量拦截
- **GIVEN** 测试文件在 RED 阶段已含 `const test = nodeTest as EachShim` 与 `test.each = ...`
- **WHEN** GREEN 阶段仅追加新测试块并实现生产代码，对比新增重复声明、改写垫片或伪造收据
- **THEN** 合法追加返回 `valid: true`，而重复声明、新增重绑定、改写垫片、无基线旧收据或伪造基线均 fail-closed 返回 `valid: false`

### Requirement: Pure MCP `specrule_new` 与 `TASKS_INCOMPLETE` 契约兼容引导
`specrule_new` MUST 保持既有 `noTasks` 可选默认语义与 CLI 对齐，并在工具描述与创建了 `tasks.md` 的成功响应（不含 `quick` 或 `noTasks: true`）以及 `TASKS_INCOMPLETE` 错误 `next` 字段中给出可执行指引。

#### Scenario [S3]: `specrule_new` 契约守恒与 `tasks.md` 精准提示
- **GIVEN** 通过 MCP 工具定义与执行器调用 `specrule_new`（分别测试 `full` 默认、`full + noTasks: true`、`quick`）及 `TASKS_INCOMPLETE` 错误提取
- **WHEN** 检查响应 `createdFiles` 与 `next`
- **THEN** `full` 默认仍生成 `tasks.md` 并附带勾选/跳过指引，`quick` 与 `noTasks: true` 不附带 `tasks.md` 提示，`TASKS_INCOMPLETE` 返回可执行 `next`

### Invariant: `specrule mcp` MUST 严禁引入新运行时依赖、严禁修改 `src/index.ts` 冻结门面导出、严禁向 `stdout` 输出任何非 JSON-RPC 帧字节、严禁通过 MCP 暴露或透传任何特权豁免/命令注入开关或放行 `projectRoot`/已登记 worktree 之外的 `cwd` 路径。

### Invariant: 活规范雷达按护栏作用域命中只读共享库或全局 `specrule-forbid` 时，绝不得向未命中且非生产文件泄漏无关护栏，且只读外部共享库绝不得触发误报 `UNCOVERED_SPEC_REQUIREMENT`；MCP 诊断展开绝不得越过脱敏边界或误把用户测试输出中的大写标识符当作 SpecRule 错误码。

### Invariant: `buildEffectiveEntries` 绝不得仅凭 `fs.existsSync` 放行软链、目录联接（junction）、隐藏目录或穿越键对应的陈旧 `spec-index.json` 缓存条目；MCP 脱敏器绝不得在 `Bearer` Base64 token 后残留 `=` 填充或在 `failedCmd.label` 中泄漏 ANSI/路径/凭据。

### Invariant: 零误杀、零安全降级与长程大仓稳定性不变量
- 正则字面量跳过、多语言探针按栈分流、批量 `git cat-file`、活跃域优先注入、共享目录 `dirPrefixes` 精确消歧与 `--ignore-cr-at-eol` 均 MUST NOT 放行任何真实高危代码、违例护栏、未授权同栈命令或缺失的红灯断言。

### Invariant: Wave 8 精准度与交互修补不得削弱既有安全门禁与公开契约
- 绝不得因 Monorepo 去噪漏检真实跨域契约引用、符号引用或护栏作用域；绝不得因基线测试垫片放行引入多重集重复声明或篡改收据白名单绕过；绝不得擅自翻转 `specrule_new` 的 `noTasks` 默认契约。
