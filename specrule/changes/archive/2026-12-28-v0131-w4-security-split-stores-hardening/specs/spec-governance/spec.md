# spec-governance 增量规范（Delta Spec）

> 增量引用模式：仅记录相对 `specrule/specs/spec-governance/spec.md` 的新增/修改条款与场景。

## ADDED Requirements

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
`dissectLivingSpec` 与 `renderSplitLivingSpec` 必须完整保留 `## Invariants` 下的 bullet 不变量、迁移至各目标的 `<!-- specrule-contracts: ... -->` 声明、preamble 围栏代码块内部的 `# ` 注释，以及护栏指令内部的多空格/Tab 正则字面量（不得通过 `\s+` 折叠破坏 `/a  b/`）。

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

### Invariant: 只读 Store 缓存严禁跟进软链/Junction 或静默接受篡改内容；无损拆分严禁静默丢弃任何不变量、契约注释或围栏代码块正文。
