# Delta Spec: spec-engine

## ADDED Requirements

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

### Invariant: 零误杀、零安全降级与长程大仓稳定性不变量
- 正则字面量跳过、多语言探针按栈分流、批量 `git cat-file`、活跃域优先注入、共享目录 `dirPrefixes` 精确消歧与 `--ignore-cr-at-eol` 均 MUST NOT 放行任何真实高危代码、违例护栏、未授权同栈命令或缺失的红灯断言。
