# Specification: governance-hardening

<!-- specrule-contracts: tests/probe-v0131-w4-security-split-stores-hardening-adversarial.test.ts, tests/v0131-w2-crucible-fixes.test.ts, tests/v0131-w4-security-split-stores.test.ts, tests/v0131-w5-risk-radar-merger-worktree-audit.test.ts, tests/v0131-w6-handoff-snapshot-worktree-update.test.ts -->

## Requirements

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

### Requirement: 护栏全局迁移单调性与跨平台大小写作用域一致（W4-A1/A3）
`isMonotonicScopeSuperset` 在 `baselineScopes` 为空（全局规则）时，无论 `forbid` 或 `require` 只要 `candidateScopes` 也为空必须返回 `true`（禁止原样迁移全局 `require` 误报 `REQUIRE_RULE_TAMPER`）；`ruleMatchesFile` 在 `win32`/`darwin` 大小写不敏感文件系统上必须与雷达视图一致按大小写不敏感匹配作用域 glob，消除“告警放行分裂”；护栏长文本滑窗重叠须扩大至窗口一半以减少跨窗多行漏检。

#### Scenario [S1]: 全局 `require` 原样迁移放行且大小写不敏感作用域精确匹配
- **WHEN** 校验 `isMonotonicScopeSuperset([], [], 'require')`（以及缩窄为 `['src/**']` 的负向场景），并在 `win32`/`darwin` 上对 `in src/Auth/**` 匹配 `src/auth/login.ts`
- **THEN** 全局原样迁移返回 `true`、缩窄返回 `false`；大小写变体路径按 OS 规则命中拦截

### Requirement: 风险分级器原生安全信号与插值 SQL 完整接通（W4-A2）
`computeReviewPlanWithPaths` 必须调用 `hasStrictRiskSignal(addedText)` 同时覆盖 `STRICT_CONTENT_REGEX` 与 `STRICT_NATIVE_CONTENT_REGEX`（Rust `TcpListener::bind`/`ring::hmac`/`subtle::ConstantTimeEq`、Go `net.Listen`）；`SOFT_STRICT_CONTENT_REGEX` 必须覆盖 `fs`/`node:fs/promises`/`require('fs')`/Rust `std::fs`/Python `sqlite3` 等 I/O 与持久化信号防止 `PURITY_ESCAPE` 误降级；`SQL_INTERPOLATION_REGEX` 必须覆盖 Rust `format!` 与 C# `$"..."`/`$@"..."` 插值 SQL。

#### Scenario [S2]: Rust Socket、计费路径 `node:fs/promises` 与 Rust/C# 插值 SQL 全部准确升格 `strict`
- **WHEN** 非安全路径引入 `TcpListener::bind`、`src/billing/refund.ts` 引入 `node:fs/promises` 或 `sqlite3`，或源码出现 `format!("SELECT * FROM users WHERE id = {}", uid)` / `$"SELECT * FROM users WHERE id = {uid}"`
- **THEN** 评审分级全部判定为 `strict`，`hasLinearSqlRisk` 返回 `hasInterpolatedDml: true`

### Requirement: 无损活规范拆分保留 Bullet 不变量、`specrule-contracts`、围栏注释与精确正则空白（W4-A4）
`dissectLivingSpec` 与 `renderSplitLivingSpec` 必须完整保留 `## Invariants` 下的 bullet 不变量、迁移至各目标的 `` 声明、preamble 围栏代码块内部的 `# ` 注释，以及护栏指令内部的多空格/Tab 正则字面量（不得通过 `\s+` 折叠破坏 `/a  b/`）。

#### Scenario [S3]: 含 Bullet 不变量、契约注释、Preamble Bash 注释与双空格正则的活规范拆分后 100% 无损
- **WHEN** 对包含上述 4 类内容的活规范执行 `generateSpecSplitPlan` + `executeSpecSplit`
- **THEN** 拆分产物同时完整保留 `CRITICAL_BULLET_INVARIANT`、`specrule-contracts: tests/big.test.mjs`、围栏内 `# keep this bash comment` 及 `/a  b/` 精确模式

### Requirement: 只读 Store 软链/Junction 隔离、缓存内容 SHA 校验与工作区指纹联动（W4-A5）
`syncSpecStores` 必须持久化 `contentSha`，`loadCachedStoreSpecs` 必须逐段校验 `specrule/.stores/<name>` 非软链/Junction 且位于仓内、并重算缓存目录 `.md` 内容哈希校验 `contentSha`（篡改或软链逃逸一律 fail-closed 进入 `invalidStores` 并产出 `STORE_CACHE_TAMPERED` / `STORE_SYMLINK_ESCAPE` 告警）；`checkForbidGuardrails` 对只读 Store 篡改/逃逸必须产出 `FORBID_RULE_TAMPER` 阻断；`computeWorkspaceFingerprint` 必须纳入 `specrule/.stores/` 与 `specrule/stores.lock`（即使被 `.gitignore` 忽略），且 `saveDiskCache` 写失败自动清理临时文件。

#### Scenario [S4]: 篡改缓存 Store 护栏或替换为仓外 Junction 时同步触发指纹变化、拒读与 `FORBID_RULE_TAMPER`
- **WHEN** 篡改已同步 `specrule/.stores/org` 内规范正文删除 `specrule-forbid`，或将缓存目录替换为指向仓外的 Junction
- **THEN** `computeWorkspaceFingerprint` 指纹立即变化、`loadCachedStoreSpecs` 拒绝加载外部/篡改内容并告警、`checkForbidGuardrails` 报 `FORBID_RULE_TAMPER` 阻断

### Requirement: L1 Git 钩子拦截子目录 `.probes/` 且 Markdown 列表缩进护栏保活（W4-A6）
`git-guard` 预提交正则必须拦截任意子目录（如 `packages/app/.probes/`）与根目录 `.probes/`；`maskMarkdownCodeForInlineDirectives` 必须遵循 CommonMark 规则仅将空行/文件头起始的 4 空格缩进块掩码为代码块，保留紧跟列表项或段落续行的缩进 `<!-- specrule-forbid/require -->` 指令。

#### Scenario [S5]: 子目录 `.probes/` 被 L1 钩子阻断提交，列表项缩进护栏生效而空行后 4 空格伪代码块仍被隔离
- **WHEN** 暂存 `packages/app/.probes/__sr_probe_leak.test.mjs` 执行 `git commit`，并解析列表缩进护栏 vs 空行后 4 空格伪代码块护栏
- **THEN** `git commit` 被 L1 钩子以非零退出阻断；列表项内缩进护栏被准确提取，而空行后 4 空格代码块内的伪指令仍被屏蔽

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

### Requirement: 交接输出边界、托管块与更新命令安全加固
`specrule handoff` 严禁覆盖仓库内任何治理证据、活规范、变更目录、钩子或配置路径，且输出中必须剥离 ANSI 转义与控制字符；`managed-block` 必须按 CommonMark 4 列制表符展开识别缩进代码块；`specrule update` 在共享存储同步失败时严禁输出成功绿勾或同步污染索引。

#### Scenario [S1]: 交接输出拒绝覆盖受保护路径并剥离 ANSI 控制序列
- **GIVEN** 存在活跃变更及含 ANSI 转义字符的活规范不变量与 `specrule-forbid` 护栏
- **WHEN** 调用 `writeHandoffFileSafely` 尝试写入 `specrule/specs/`、`specrule/spec-index.json`、`specrule/changes/<id>/evidence.md`、`.red-receipt.json`、`.reviewed-snapshot.json`、`.claude/hooks/` 或 `.husky/`，或调用 `buildHandoffSummary` / `renderHandoffMarkdown` 生成交接摘要
- **THEN** 所有受保护路径写入均被拒绝并抛出 `INVALID_ARGUMENT`，正常仓外或普通工作路径仍可写入，且交接摘要与 Markdown 不包含任何原始 ANSI 转义或控制字符

#### Scenario [S2]: 托管块保留空格加制表符缩进代码块且 update 在存储失败时诚实报错
- **GIVEN** Markdown 文档包含 ` \t<!-- SPECRULE:START -->` 构成的 4 列缩进代码块，以及配置了不可达共享存储的 `specrule/config.yaml`
- **WHEN** 执行 `applyCustomManagedBlock` 与 `runUpdateCommand`
- **THEN** 空格加制表符缩进代码块内的示例标记被完整保留不被篡改，且 `runUpdateCommand` 在 `storeRes.ok === false` 时返回退出码 `1`、不打印成功绿勾 `✔` 且不向索引写入半残外部存储

### Requirement: 复审快照防软链隐身与跨行高危注入阻断
`collectWorkspaceSnapshot` 与 `refreshReviewAfterImportantFix` 必须纳入目录树与工作区符号链接/联接指纹，并在审查后增量修复中同时识别新增行与跨行拼接后新引入的高危安全信号。

#### Scenario [S3]: 审查后新增软链/联接或跨行拆分 SQL 注入均阻断 --refresh-review
- **GIVEN** 一个已通过 `standard` 级审查的普通变更，且生产代码原有未插值的多行 `SELECT * FROM users` 字面量
- **WHEN** 审查后在 `specrule/specs/` 或 `src/` 下引入目录联接/符号链接，或仅修改后续一行拼接 `+ " WHERE id=" + id;` 构成跨行 SQL 注入后执行 `refreshReviewAfterImportantFix`
- **THEN** 两种攻击路径均抛出 `REVIEW_REFRESH_DENIED` 阻断快捷刷新，而审查后不含高危信号且无软链变更的小幅安全修复仍可正常放行

### Requirement: 工作树联接逃逸与分离头数据保护
`createChangeWorktree` 必须拒绝向符号链接/目录联接指向的 `<repo>-worktrees` 创建工作树；`mergeChangeWorktree` 必须在关联工作树处于分离头（detached HEAD）或偏离记录分支时 fail-closed 拒绝合并清理，避免静默销毁未合并提交。

#### Scenario [S4]: 阻断工作树根联接逃逸并保护分离头未合并提交不被 --clean 销毁
- **GIVEN** `<repo>-worktrees` 被预置为指向仓外目录的目录联接，或另一关联工作树被切换至 detached HEAD 并新增未合并提交
- **WHEN** 分别调用 `createChangeWorktree` 与 `mergeChangeWorktree(..., { clean: true })`
- **THEN** 两者均抛出 `WORKTREE_ERROR` 阻断执行，仓外目录零写入，分离头关联工作树及其提交被完整保留，正常位于声明分支的提交仍可正常合并清理

### Requirement: 校验器证据精确匹配与基线重锚凭证联动失效
`verifier` 在复用新鲜验证证据时必须基于 CommonMark 代码块遮罩并精确校验 `(exit 0, <ms>ms)` 格式，且直接执行优化必须校验目标为普通文件；`reanchorChangeBaseline` 改写基线锚点时必须同步清除陈旧的验证指纹、审查与探针凭证。

#### Scenario [S5]: 校验器拒绝伪造 exit 0999 证据复用并禁止将目录当作直连可执行文件
- **GIVEN** `evidence.md` 中存在伪造的 `(exit 0999, 10ms)` 通过行，或将绝对目录路径传入 `verifyChange` 的 `testCommand`
- **WHEN** 分别以 `reuseFreshVerification: true` 和目录 `testCommand` 调用 `verifyChange`
- **THEN** 伪造的 `exit 0999` 证据被拒绝复用（触发真实重跑），目录路径不再误走 `shell: false` 触发 `spawn ... ENOENT/EACCES`，真实合法 `(exit 0, <ms>ms)` 证据仍可正常复用

#### Scenario [S6]: 基线重锚同步作废陈旧验证指纹、审查记录与复审快照
- **GIVEN** 一个已记录 `verifiedFingerprint`、`review` 批准与 `.reviewed-snapshot.json` 的变更在提交新代码后执行基线重锚
- **WHEN** 调用 `reanchorChangeBaseline(repo, changeId, 'HEAD')`
- **THEN** `.specrule.yaml` 中的 `baseSha`/`baseTree` 与本地锚点 ref 更新至目标提交，同时 `verifiedFingerprint`、`verifiedAt`、`verifiedArtifactsFingerprint`、`verifiedCommandsDigest`、`review`、`probe` 及 `.reviewed-snapshot.json` 全部被同步清除

### Invariant: `specrule mcp` 绝不暴露 `specrule_probe` 工具或绕过参数；关键词去噪不得误杀有效领域词或改变 `aliases` 既有重命名追溯语义。

### Invariant: 只读 Store 缓存严禁跟进软链/Junction 或静默接受篡改内容；无损拆分严禁静默丢弃任何不变量、契约注释或围栏代码块正文。

### Invariant: 去注释风险分级遇截断块注释/未闭合字符串必须 fail-closed 保留原文；雷达、合并器、工作树与探针审计严禁跟进仓外软链或静默放行空断言/语义非法配置。

### Invariant: 治理证据保护、复审防绕过与工作树安全不变量
- 任何 `handoff --out` / `--temp` 写入严禁覆盖 `specrule/specs/`、`specrule/changes/`、`specrule/spec-index.json` 或钩子目录，且不得将未清洗的 ANSI 控制序列注入交接上下文。
- 复审快照与 `--refresh-review` 严禁静默忽略符号链接/目录联接或放行跨行拆分引入的高危安全信号；工作树清理严禁静默销毁分离头未合并提交；基线重锚严禁保留旧基线上的验证与审查凭证。
