# spec-engine 增量规范（Delta Spec）

> 增量引用模式：仅记录相对 `specrule/specs/spec-engine/spec.md` 的新增/修改条款与场景。

## Invariants
- 活规范雷达按护栏作用域命中只读共享库或全局 `specrule-forbid` 时，绝不得向未命中且非生产文件泄漏无关护栏，且只读外部共享库绝不得触发误报 `UNCOVERED_SPEC_REQUIREMENT`；MCP 诊断展开绝不得越过脱敏边界或误把用户测试输出中的大写标识符当作 SpecRule 错误码。

## ADDED Requirements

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
