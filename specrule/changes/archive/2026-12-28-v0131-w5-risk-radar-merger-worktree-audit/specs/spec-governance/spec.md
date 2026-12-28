# spec-governance 增量规范（Delta Spec）

> 增量引用模式：仅记录相对 `specrule/specs/spec-governance/spec.md` 的新增/修改条款与场景。

## ADDED Requirements

### Requirement: 风险分级器安全剥离代码注释且对截断 Hunk 保持 Fail-Closed（W5-A1）
`risk-rules.ts`、`plan-engine.ts` 与 `workspace-diff.ts` 在检测 `STRICT_CONTENT_REGEX`、`STRICT_NATIVE_CONTENT_REGEX`、`SOFT_STRICT_CONTENT_REGEX`、`STANDARD_CONTENT_REGEX` 与 `detectBehaviorDomains` 时，必须先使用词法状态机剥离纯代码注释（保留所有字符串/模板字面量如 `from 'node:child_process'`、`require('fs')` 与模板插值 `${eval(...)}`）；若 diff hunk 因上下文截断出现未配对块注释（如前导 `*/` 或未闭合 `/*`）或未闭合引号/模板串，必须 fail-closed 回退未剥离原文，杜绝伪注释绕过或把注释中的 `// Never uses eval()` 误升为 `strict`。

#### Scenario [S1]: 纯注释内 `eval()`/`TcpListener::bind` 不误升 `strict`，真实导入/模板插值/截断块注释继续严拦
- **WHEN** `src/reports/export.mjs` 仅在注释中提及 `// Never uses eval()` / `/* Avoid TcpListener::bind */`，对比真实 `import('node:child_process')`、模板 `${eval("1")}` 及截断块注释 `tail */\nconst x = eval(u);`
- **THEN** 纯注释场景 `hasStrictRiskSignal` 返回 `false`；真实导入、模板插值与截断块注释全部返回 `true`

### Requirement: 规范雷达禁止软链越界读取、过滤关键字噪音并精准过滤展示护栏（W5-A2）
`matcher.ts` 在读取目标文件做符号引用扫描前必须校验每一段非软链/Junction 且真实路径位于 `projectRoot` 内；符号匹配必须采用词边界（`\b`）并跳过编程语言保留字/高频泛化词（如 `export`/`import`/`return`/`invalid`/`security` 等）与代码注释；`guardrailScopes` 匹配在 `win32`/`darwin` 均按大小写不敏感对齐；`collectActiveGuardrailSummaries` 在传入显式 `targetPaths` 时不得展示作用域与目标毫不相干的局部护栏；`formatActiveGuardrailsContextLines` 展示正则模式时必须保留原始内部多空格（如 `/a  b/`）。

#### Scenario [S2]: 软链目录零泄露、关键字 `export` 零跨域误命中、局部护栏按目标过滤且 `/a  b/` 展示不压扁
- **WHEN** 查询指向仓外 Junction 的路径、`src/discounts/calc.mjs`（对照含 `export` 关键词的 `reports-core`）及带 `in src/ledger/**` `/a  b/` 的护栏展示
- **THEN** 仓外软链返回 `null`、`export` 不再误命中 `reports-core`、`collectActiveGuardrailSummaries` 过滤无关作用域局部护栏且展示保留 `/a  b/`

### Requirement: 增量合并器无损去重围栏不变量、CommonMark 剥离列表临时契约与跨平台护栏去重（W5-A3）
`delta-merger.ts` 的 `deduplicateInvariantHeadings` 必须与 `spec-parser.ts` 对齐完整吞并 `### Invariant:` 内的围栏代码块，防止二次合并重复残留代码块正文；`buildEqualLengthCodeMask` 必须遵循 CommonMark 规则保留列表项内缩进的临时指令供 `stripTransientContractDirectivesOutsideFences` 彻底剥离；`guardrailCanonicalKey` 在 `win32`/`darwin` 必须对作用域做大小写归一化去重。

#### Scenario [S3]: 含围栏代码块不变量、列表缩进 `specrule-migrate-contract` 与大小写变体护栏合并后无重复无残留
- **WHEN** 对含围栏 `### Invariant:`、列表缩进 `specrule-migrate-contract` 与 `in src/Auth/**` / `in src/auth/**` 的增量执行 `mergeDeltaSpec`
- **THEN** 围栏不变量正文仅出现 1 次、`specrule-migrate-contract` 彻底清除、大小写等价护栏不重复追加

### Requirement: 工作树写集规范化 `..`、识别目录文件包含并安全解析多 `[files:]`（W5-A4）
`globs-slices.ts` 的 `normalizeGlob` 必须折叠 `//`、`/./`、尾斜杠与内部 `..` 路径段；`globsPotentiallyOverlap` 对无通配符路径必须检测目录包含关系（如 `src/auth` 与 `src/auth/login.ts`）；`parseTaskFileSlices` 必须屏蔽行内反引号代码中的伪 `[files:]` 并采集同一任务行内的全部 `[files: ...]` 声明。

#### Scenario [S4]: `src/x/../auth/login.ts` 与 `src/auth` 均正确检出碰撞，且任务行多 `[files:]` 忽略反引号诱饵
- **WHEN** 检验 `globsPotentiallyOverlap('src/x/../auth/login.ts', 'src/auth/login.ts')`、`globsPotentiallyOverlap('src/auth', 'src/auth/login.ts')` 与含反引号诱饵及双 `[files:]` 的任务行
- **THEN** 两组重叠均返回 `true`；任务切片忽略反引号内诱饵并完整收集全部真实声明路径

### Requirement: `doctor --fix` 拒绝语义非法配置并阻断穿写软链适配器目录（W5-A5）
`runDoctorAutoFix` 必须在写盘前同时校验 `parseError` 与 `configErrors`（任何语义错误如非法 `workflow.riskGlobs` 均 fail-closed 报错零修改），并在执行适配器修复前校验目标技能/工具目录（`.agents/skills` 及选中工具对应目录）非软链/Junction，杜绝穿写仓外。

#### Scenario [S5]: 非法 `workflow.riskGlobs` 与软链 `.agents/skills`/`.claude` 均被 `doctor --fix` 阻断且零外部写入
- **WHEN** `config.yaml` 含合法 YAML 但非法类型 `riskGlobs: "bad-scalar"`，或将工具/技能目录替换为指向仓外的 Junction 后执行 `runDoctorAutoFix`
- **THEN** 两种场景均返回明确错误且不向仓外写入任何文件

### Requirement: 探针静态审计封堵注释命令复用、空用例、未知字母数字标签与软链逃逸（W5-A6）
`assertProbeCommandNotReusingOrdinaryTestCmd` 必须在剥离 shell 注释（如 `# .probes`）后判断命令是否真实指向探针路径且非普通 `testCommand`；`staticAuditProbeFiles` 必须校验每个探针文件非软链且真实路径位于 `.probes/` 与仓内、校验每个 `test/it` 用例均含至少 1 条真实断言（禁止“1 空用例 + 1 双断言”蒙混）、拦截未知字母数字场景标签（如 `[S1a]`/`[REQ_99]`）、并在 `countEffectiveCodeLines` 正确追踪同一行内的多段块注释。

#### Scenario [S6]: `npm test # .probes`、空断言用例、`[S1a]` 伪标签及 `.probes/` 仓外 Junction 均被静态审计阻断
- **WHEN** 分别传入 `npm test # .probes`、含 0 断言用例的探针、含 `[S1a]` 未知标签的探针以及位于 `.probes/` 仓外 Junction 下的探针文件
- **THEN** 全部 4 类绕过尝试均抛出 `PROBE_INVALID` 阻断

### Invariant: 去注释风险分级遇截断块注释/未闭合字符串必须 fail-closed 保留原文；雷达、合并器、工作树与探针审计严禁跟进仓外软链或静默放行空断言/语义非法配置。
