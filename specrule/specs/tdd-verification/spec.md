# Specification: tdd-verification

## Requirements

### Requirement: Cross-Language Risk Path Tokenization, 8-Language Test Case Counting, and Non-Standard Git Hardening
系统 MUST 支持跨语言 PascalCase/CamelCase 路径风险识别、按扩展名分流的 8 语言统一测试用例计数与旧基线无损迁移、非标准 Git 布局切片 RED 守卫、白名单等号测试参数提取，以及永不截断的 `numstat -z` 审查统计过滤。

#### Scenario [G1]: PascalCase / CamelCase 路径准确命中风险分档且常见近似词零误报
- **GIVEN** 生产改动涉及 `src/AuthController.java`、`src/AuthenticationService.java`、`src/SecurityFilter.java`、`src/JWTVerifier.java`、`src/OAuth2Client.java`、`src/PaymentService.cs`（纯计算 vs 异步 I/O）与 `src/reconcile/LedgerPager.java`；另有近似非风险路径 `src/AuthorService.java`、`src/authentic.ts`、`src/ClockService.ts`、`src/Syntax.ts`、`src/Restore.ts`、`src/Tokenizer.ts`、`src/Secretary.java`
- **WHEN** 执行 `hasStrictRiskSignal` 与 `computeReviewPlan`
- **THEN** 高危安全路径触发 `strict`、`PaymentService.cs` 保持纯度逃逸（纯计算 `standard` / 含 I/O `strict`）、`LedgerPager.java` 触发 `standard`，而所有近似反例路径均保持 `light` 零误报

#### Scenario [G2]: 8 语言扩展名分流测试计数准确排除注释与跳过用例，并无损迁移旧 v1 契约基线
- **GIVEN** 分别包含 JS/TS、Python、Go、Rust（含 `#[tokio::test]` 与 `#[ignore = "reason"]`）、C++（含 `DISABLED_`）、C#（含 `[Fact(Skip="...")]`）、Java/Kotlin（含 `@Test`/`@ParameterizedTest`/`@Disabled`）的测试文件，以及在 `.ts` 字符串字面量或注释中出现 `@Test`/`def test_` 的反例；另存在未带 `counterVersion` 的旧 v1 `spec-index.json` 基线
- **WHEN** 执行 `countTestCases`、`updateSpecIndex` 与 `checkLivingContractIntegrity`
- **THEN** `traceability` 与 `spec-index` 复用同一计数结果且注释/字面量/跳过用例均不误计；Java/C#/C++/Rust-tokio 测试成功绑定 `contractTests`（标记 `counterVersion: 2`）；旧 v1 基线因口径收敛变小时不误拦 `CONTRACT_TEST_SHRINK`，但真实删除测试仍触发 `CONTRACT_TEST_SHRINK`

#### Scenario [G3]: 非标准 Git 布局（`--separate-git-dir` / bare 仓 / 旧版 Git porcelain）切片 RED 守卫一致生效且零误伤
- **GIVEN** 在 `--separate-git-dir` 仓库、bare 仓联动 worktree、以及 C-quote 空格路径的旧版 porcelain 输出下构造主工作树、已登记切片工作树、普通开发者工作树与超过 32 兄弟工作树的 bare 仓
- **WHEN** 执行 `recordRedReceipt` 与 `parseGitWorktreeListPorcelain`
- **THEN** 主工作树与普通开发者工作树一律放行，已登记切片工作树（含 `--separate-git-dir` 与 bare 仓）、主项 `prunable`、超上限 bare 兄弟数或损坏 `.specrule.yaml` 一律抛出 `RED_RECEIPT_INVALID`

#### Scenario [G4]: 白名单等号连写测试参数支持空格引号与反斜杠归一，拒绝非白名单与路径穿越
- **GIVEN** 已提交的 RED 测试文件 `tests/committed.test.mjs` 与含空格测试文件 `tests/with space.test.mjs`，分别传入 `--test=tests/committed.test.mjs`、`--test="tests/with space.test.mjs"`、`--file=tests\\committed.test.mjs`，以及非法干扰参数 `--test-timeout=5000`、`--reporter=junit.xml`、`--test=`、`--test=../outside.test.mjs`
- **WHEN** 执行 `recordRedReceipt`
- **THEN** 合法白名单等号参数精准收敛 RED 快照到目标测试文件（不拉入无关测试），非白名单键、空值与越界穿越路径均被拒绝忽略而不崩溃或逃逸 `projectRoot`

#### Scenario [G5]: 超深 Monorepo 路径下 `Tracked Diff Stat` 零 `specrule/` 泄漏且保留合法 `docs/spec.md` 与二进制文件
- **GIVEN** 在超过 180 字符的深层 Monorepo 变更目录中修改 `evidence.md`、`proposal.md`、`.specrule.yaml`，同时修改合法的 `docs/spec.md`、生产文件与二进制文件
- **WHEN** 执行 `buildReviewBrief`
- **THEN** `Tracked Diff Stat` 基于 `--numstat --no-renames --no-ext-diff --no-textconv -z` 完整过滤所有 `specrule/` 路径（零截断泄漏），准确展示生产文件、`docs/spec.md` 与二进制 `Bin` 行，且超过 40 行时优雅截断并附总计行

### Requirement: Cross-Process Trust Locking, Audited Contract Migration, Scoped Attribution, and Read-Only Guardrails
系统 MUST 在并发写入信任账本时提供跨进程互斥与 Windows `EPERM`/`EBUSY` 退避重试、在合法重构与废弃需求时提供受控可审计的契约迁移/退役通道、在多能力变更中精准归属契约测试并幂等去重 `Invariant`、在只读 Store 与活规范中支持机械强校验 `specrule-forbid` 护栏，并在无 `pytest` 的 Python 仓与 Autopilot 暂停场景提供可执行直指。

#### Scenario [H1]: 8 路并发写入 `trusted-commands.json` 零 `EPERM`、零丢写，且陈旧锁安全回收、只读目录快败
- **GIVEN** 8 个并发进程同时对同一 `trusted-commands.json` 反复执行 `trustVerificationCommands` 与 `isVerificationTrusted`，以及存在已死 PID / 超龄陈旧 `.lock` 文件、空锁文件、与不可写只读目标路径
- **WHEN** 执行跨进程加锁读写与 `writeFileAtomically`
- **THEN** 并发压测实现 0 `EPERM` 崩溃与 0 静默丢写；空锁在未超龄前视为存活不被误抢，过期陈旧锁通过原子改名复核安全回收，超时抛出 `TRUST_LOCK_TIMEOUT` 而绝不降级无锁写

#### Scenario [H2]: 合法 `MODIFIED`/`REMOVED` 契约迁移与退役通过审计门禁并清理僵尸账本，纯 `ADDED` 或伪造声明一律拦截
- **GIVEN** 既有活规范绑定 `tests/legacy-parser.test.ts`（基线 4），分别构造：① `MODIFIED` + `REMOVED`（含活规范真实存在的需求名）+ `<!-- specrule-migrate-contract: tests/legacy-parser.test.ts -> tests/v2-parser.test.ts -->`（3 条有效测试）；② `REMOVED` + `<!-- specrule-retire-contract: tests/legacy-parser.test.ts | Deprecated legacy line parser removed in v2 -->`；③ 反例：纯 `ADDED` 变更伪造迁移/退役指令、仅 `MODIFIED` 却偷减用例数、`newRel` 指向其他能力已有契约、空占位 `REMOVED` 或把 `oldRel` 原文当 reason
- **WHEN** 执行 `checkLivingContractIntegrity`、`buildReviewBrief` 与 `updateSpecIndex`
- **THEN** ①② 合法放行并在 `.review-brief.md` 强制曝光，归档后从 `spec-index.json` 清除旧绑定、绑定 `tests/v2-parser.test.ts`（`baselineTestCount: 3, counterVersion: 2`）并将已物理删除的 `paths` 移入 `aliases`；所有 ③ 类反例一律继续抛出 `CONTRACT_TEST_SHRINK` 阻断

#### Scenario [H3]: 多能力共用 `[S1]`/`[S2]` 时契约归属零跨能力污染、自身基线精准刷新且 `Invariant` 保序去重
- **GIVEN** 仓库中能力 `billing-calc` 已归档且 `tests/invoice-calc.test.ts` 含 `[S1]`/`[S2]`；随后能力 `notify-format` 提交并合并含 `[S1]`/`[S2]` 的 `tests/webhook-format.test.ts`（从 1 条增至 4 条）且增量规范重复声明既有 `### Invariant:`
- **WHEN** 执行 `scanScenarioTraceability`、`mergeDeltaSpec` 与 `updateSpecIndex`
- **THEN** `notify-format` 优先命中本变更优先集（`.red-receipt.json` / `mergedCommits` / `touchGlobs` / dirty git），`notify-format.contractTests` 精准刷新 `tests/webhook-format.test.ts` 基线为 `4` 且零混入 `tests/invoice-calc.test.ts`；合并后的活规范与索引中 `Invariant` 按 NFKC 保序去重不重复

#### Scenario [H4]: 只读 Store 与活规范 `specrule-forbid` 机械拦截新增违规生产代码，拒绝非法/ReDoS 规则与规则篡改
- **GIVEN** 只读外部 Store 与本地活规范声明 `<!-- specrule-forbid: /debug_skip_signature|bypass_auth/i | 严禁验签旁路开关 -->`，并分别测试：① 生产代码新增 `debug_skip_signature=False`（含跨行 hunk）；② 仅在注释或测试文件中提及 `debug_skip_signature`；③ 含嵌套量词 `(a+)+` 或量化分支 `(a|aa)+` 或语法错误的非法规则；④ 活跃变更试图删除/篡改基线活规范中的 `specrule-forbid` 行
- **WHEN** 执行 `checkForbidGuardrails` 与 `verify` / `finish`
- **THEN** ① 触发 `GUARDRAIL_VIOLATION`（附 `file:line` 与原因）硬阻断；② 注释与测试文件零误报放行；③ 触发 `FORBID_INVALID_RULE` fail-closed；④ 触发 `FORBID_RULE_TAMPER` 硬阻断

#### Scenario [H5]: Autopilot 协议要求暂停确认前先落盘草稿与精确字面量，无 `pytest` Python 仓输出 `unittest.TestCase` 探针直指
- **GIVEN** 启用中文协议渲染 `renderManagedInstructionBody`，以及一个变更 `.py` 生产文件且无 `pytest` 环境的 Python 仓库
- **WHEN** 生成协议指令、`.review-brief.md` 与 `PROBE_EVIDENCE_REQUIRED` 提示
- **THEN** 协议明确要求多文件 `full` 任务暂停确认前先 `specrule new` 落盘草稿并原样保留精确错误码/常量；Python 无 `pytest` 简报与探针提示明确指出须编写 `unittest.TestCase` 子类而非裸 `def test_*` 函数

### Requirement: Python Docstring Scenario Traceability
`scanScenarioTraceability` SHALL 识别 Python `def test_*` / `async def test_*` 函数体首条逻辑语句中的标准 docstring（`"""`/`'''`/`"`/`'` 及 `r`/`u` 前缀）所含 `[Sn]` / `@spec Sn` 标签，同时严格隔离函数体普通字符串、f-string 与相邻测试函数。

#### Scenario [S4]: 映射 Python 首语句 docstring 标签并排除函数体字符串、f-string 与多装饰器跳过测试
- **GIVEN** `.py` 测试文件含标准 docstring `[S1]`、多行签名 `async def test_*` 下的 `r"""@spec S2"""`、f-string `f"[S3]"`、函数体第二行字符串 `"[S4]"`、以及多装饰器 `@pytest.mark.skip` 下的 `[S5]`
- **WHEN** 调用 `scanScenarioTraceability`
- **THEN** `S1` 与 `S2` 成功映射，`S3` 与 `S4` 保持未映射，`S5` 标记为 `skipped`

### Requirement: CLI Verification Override Governance & Unified Trust Gate
`specrule verify`（含 `--red` 与 `--close`）与 `specrule finish` MUST 在任何子进程执行前完成配置覆盖合法性检查与 Trust Gate 校验：非空配置命令在非 TTY 下不得被异源 `--test`/`--lint`/`--build` 静默替换，任何未受信任命令不得无 `--trust` 直接执行。

#### Scenario [S1]: 非 TTY 阻断异源 CLI 命令覆盖与未授权执行并兼容合法单文件 RED
- **GIVEN** 仓库已配置失败的 `verification.testCommand` / `lintCommand`
- **WHEN** 非 TTY 下调用 `specrule verify <id> --test "<evil>"`、`specrule finish <id> --test "<pass>"` 或附加 `--trust` 尝试覆盖配置命令
- **THEN** 命令分别以非 0 退出码硬拒绝（`VERIFY_OVERRIDE_DENIED` 或 `VERIFY_COMMANDS_UNTRUSTED`），绝不执行未受信任代码且绝不归档损坏代码；而当配置槽位为空且传 `--trust`，或 `verify --red --test "<trusted-runner> <in-repo-test-file>"` 时正常通过。

### Requirement: Unbypassable Multi-Language TDD RED-to-GREEN Conservation
`verifyRedReceiptAtGreen()` 与 `specrule verify` MUST 拦截一切削弱、短路、吞异常、变量/函数提升遮蔽、或顶层 import 替换的 RED 测试篡改行为，同时保留良性空白/注释微调与纯块尾追加断言。

#### Scenario [S2]: 阻断块内外全部 RED 篡改向量且 `verify` 零副作用硬失败
- **GIVEN** 已为失败测试记录有效的 `STRONG` RED 回执并做最小生产代码改动
- **WHEN** 篡改 RED 测试（恒真替换 `assert(1,1)`、前置 `return;`、`if (false)` / `if False:` 包裹、`try {} catch {}` / `except: pass` 吞异常、块尾 `function` 提升遮蔽、或顶层替换 `import` 绑定）后运行 `specrule verify <id>`
- **THEN** `verifyRedReceiptAtGreen()` 返回 `valid: false`，`specrule verify <id>` 以退出码 `2`（`RED_RECEIPT_INVALID`）硬失败且不写入 `evidence.md` 或 `lastVerifiedFingerprint`；而原测试块仅增注释或块尾合法追加新断言时返回 `valid: true`。

### Requirement: Linear SQL Risk Classification Without PURITY_ESCAPE Downgrade
`computeReviewPlan()` MUST 识别 SQL DML/DDL 与原始查询执行 API 及 SQL 拼接/插值，阻止含 SQL 逻辑的支付/账单文件被 `PURITY_ESCAPE` 降级为 `standard`。

#### Scenario [S4]: 支付域 SQL 拼接升级为 `strict` 且纯内存数学保持 `standard`
- **GIVEN** 变更包含 `src/payments/checkout.ts`（含 ``SELECT * FROM accounts WHERE id=${sqlQuery}``）或纯内存四则运算文件 `src/payments/calc.ts`
- **WHEN** 调用 `computeReviewPlan()`
- **THEN** 含 SQL 拼接/DML 的 `checkout.ts` 判定为 `strict`（绝不降级），且纯内存数学 `calc.ts` 仍保持 `standard` 无误报。

### Requirement: Trusted-Base Targeted RED Command Specialization
当仓库配置的 `verification.testCommand` 已在本地信任存储中受信任时，`specrule verify <id> --red --test <scoped>` MUST 允许无 Shell 元字符、无危险标志的安全单文件/单目标裁剪（如 `cargo test --test <ident>`、`npx vitest run <in-repo-test>`、`pytest <in-repo-test>`、`go test ./<pkg>`）免二次 `--trust` 执行且全程以 `shell: false` 防止命令注入；未信任仓库保持严格零信任拒止。

#### Scenario [S2]: 已信任配置命令支持安全定向 RED 裁剪且拦截未信任或注入变体
- **GIVEN** 仓库 `config.yaml` 中 `cargo test` 或 `npx vitest run` 已受信任
- **WHEN** 无 `--trust` 运行 `verify --red --test "cargo test --test quota_tests"` 或 `verify --red --test "npx vitest run tests/discount.test.ts"`
- **THEN** 放行并以 `shell: false` 直接执行；而对未信任仓库、或含 `;`/`&`/`%VAR%`/`--config`/`-e`/越界路径的变体一律以退出码 `3`（`VERIFY_COMMANDS_UNTRUSTED`）硬拦截。

### Requirement: Zero-False-Positive Additive Helper & Suite Tolerance in RED-to-GREEN Conservation
`verifyRedReceiptAtGreen()` MUST 在 100% 保持全部 Y1 篡改拦截能力的前提下，允许 GREEN 阶段在既有 RED 块外部新增纯兄弟辅助函数（JS/TS `function`、Rust `fn`、Go `func`、Python `def`）及不含原 RED 块且无钩子/非 `.skip/.only` 的新增 `describe`/`context`/`suite` 分组。

#### Scenario [S3]: 放行无害新增辅助函数与新 `describe` 分组且继续拦截遮蔽/包裹/钩子篡改
- **GIVEN** 已记录包含原 RED 块的 `.red-receipt.json` 并修改了生产代码
- **WHEN** 在原 RED 块保持完整不变的前提下，于块外新增不冲突的辅助函数（如 Rust `fn make_guard`、TS `function makeItem`）及纯新增 `describe('boundary', ...)` 分组
- **THEN** `verifyRedReceiptAtGreen()` 返回 `valid: true`；而若新增函数名与已导入或原块引用符号重名、包含 `assert.*=` / `before()` / `eval`、或用 `describe.skip` / `if (false)` 包裹原 RED 块，则严格返回 `valid: false`。

### Requirement: Ordinary-Path Structured SQL DML & Auth Declaration Risk Escalation
`computeReviewPlan` MUST 在普通生产路径上识别去注释后的结构化 SQL DML 与鉴权/权限控制函数声明，在 `quick` 模式下触发 `exit 4` 升级，同时避免对纯 UI 辅助函数、注释 SQL 及普通英文文案误报。

#### Scenario: [S1] 普通路径鉴权声明+SQL/租户组合升 STRICT，独立 SQL DML 或鉴权声明升 STANDARD 并触发 quick exit 4
- **WHEN** `quick` 变更修改普通生产文件 `src/orders.mjs` 新增 `export function authorizeOrderAccess(user, tenantId)` 与参数化多行 `SELECT id, tenant_id FROM orders WHERE tenant_id = $1`，或仅新增参数化 SQL DML / 独立 `checkPermission(user, role)` 声明
- **THEN** 鉴权声明+SQL/租户组合定级 `strict`（原因含 `AUTH_SQL_OR_TENANT`），独立参数化 SQL DML 或带安全语境的鉴权声明定级 `standard`（原因含 `SQL_DML` 或 `AUTH_DECLARATION`），在 `quick` 模式下执行 `finish` / `verify --close` 必返回 `exit 4` 并自动升级为 `full`。

#### Scenario: [S2:edge] 纯 UI 名称、注释 SQL 与普通英文文案不误升档
- **WHEN** 生产文件仅新增纯 UI 辅助函数 `export function authorizeBanner() { return '<div>Click</div>'; }`、注释 `// SELECT id FROM orders WHERE id = 1` 或英文提示 `"Please select an option from the dropdown"`
- **THEN** `computeReviewPlan` 保持 `riskFloor: 'light'` 且不触发 `quick` 升级。

### Requirement: Rust Negative Assertion Coverage in Diff-to-Test Audit
`computeDiffToTestAudit` MUST 精准统计 Rust `#[should_panic(expected = "...")]`（含带空格与字符串内含 `)` 变体）、`assert!(...is_err())`、`.unwrap_err()`、`.expect_err()` 与 `matches!(..., Err(...))`，同时不误计 `assert!(r.is_ok())`、裸 `if r.is_err()` 及非 Rust 文件中的同名调用。

#### Scenario: [S7:edge] Rust 负向断言全覆盖且排除正向断言与非断言控制流
- **WHEN** `computeDiffToTestAudit` 审计新增 `#[should_panic(expected = "bad ) paren")]`、`#[should_panic ]`、`assert!(res.is_err())`、`res.unwrap_err()`、`res.expect_err("msg")`、`assert!(matches!(res, Err("E")))`、`assert!(res.is_ok())`、`if res.is_err() { return; }` 的 `.rs` 测试文件，以及含 `matches!(x, Err(1))` 的非 `.rs` 文件
- **THEN** `.rs` 测试文件精确计 6 条负向断言，`assert!(res.is_ok())`、裸 `if res.is_err()` 与非 `.rs` 文件中的 Rust 语法均不被误计。

### Requirement: ESM 缺失命名导出编译期 RED 识别与防伪造校验
`classifyRedOutput` 与 `recordRedReceipt` MUST 将 Node/V8/Bun ESM 纯 TDD 缺失命名导出 `SyntaxError` 识别为合法 `weak` 编译期 RED，同时严格拒绝真实语法错误与伪造输出。

#### Scenario: [S1] Node/Bun ESM 缺失命名导出归类为合法 weak RED
- **GIVEN** 测试文件以 `import { toUniqueSlug } from '../src/slug.mjs'`（或别名 `import { foo as bar } from '../src/a.mjs'`）导入尚未实现的导出
- **WHEN** 执行 `specrule verify <id> --red` 且运行器仅报行锚定 ESM 缺导出 `SyntaxError`
- **THEN** `classifyRedOutput` 返回 `quality: "weak"` 且 `recordRedReceipt` 校验原导出名与模块说明符匹配后成功写入 RED 回执

#### Scenario: [S2] 真实 SyntaxError 与伪造缺导出字符串必须被拒绝
- **GIVEN** 输出包含真实 `SyntaxError`/`ParseError`/`Unexpected token`，或测试未导入对应 `(moduleSpecifier, exportName)` 仅打印伪造 `SyntaxError: The requested module ... does not provide an export named ...`
- **WHEN** 执行 `classifyRedOutput` 或 `recordRedReceipt`
- **THEN** 必须判定为 `invalid` 并抛出 `RED_RECEIPT_INVALID`

### Requirement: Python RED 守恒作用域精确判定
`verifyRedReceiptAtGreen` 校验新增 Python 测试块（`blockKind === 'python'`）的外层共享符号写保护时 MUST 遵循 Python 作用域语义：跳过函数调用括号内的关键字参数（如 `self.subTest(expires_at=expires_at)`）及局部赋值/`for`/`with as` 变量，仅在块内显式声明 `global`/`nonlocal` 指向受保护外层符号时触发外层裸赋值拦截；模块顶层篡改、属性/下标写操作与 `globals()`/`vars()`/`setattr`/`__dict__`/`monkeypatch`/`unittest.mock` MUST 继续严格阻断。

#### Scenario: [S3] Python 关键字参数零误报与真实外层篡改零漏报
- **WHEN** 已录 RED 的 Python 测试文件顶层存在含 `expires_at` 形参的辅助函数与全局常量 `SECRET`，GREEN 阶段新增测试方法包含 `for expires_at in (1, 2): with self.subTest(expires_at=expires_at):` 或局部变量赋值 `SECRET = "local"`
- **THEN** `verifyRedReceiptAtGreen` MUST 判定守恒通过（零误报）；若新增测试块包含 `global SECRET` 并重绑 `SECRET = "tampered"`，或通过 `SHARED[0] = 1`、`SHARED.val = 1`、`globals()["SECRET"] = "x"`、`setattr(...)` 篡改外层共享状态，MUST 判定守恒失败（`valid === false`）

### Requirement: Rust 跨行局部断言增量 Diff 与 Python 多级 PEP 420 命名空间包
`computeDiffToTestAudit()` 扫描 Rust（`.rs`）增量工作区或合并提交 diff 时，若新增/修改行落在多行 `assert!(`、`assert_eq!(`、`assert_ne!(`、`debug_assert!(` 或 `#[should_panic(` 语句内部，MUST 向上向下展开至完整封闭断言语句再执行负向断言计数，且绝不得把普通 `if res.is_err()` 误计入；`resolvePythonUnittestDottedTestFile()` MUST 支持多级嵌套 PEP 420 无 `__init__.py` 命名空间包（如 `tests.unit.auth.test_guard`）。

#### Scenario: [S3] Rust 跨行局部断言不漏计与多级 PEP 420 命名空间包
- **WHEN** 已提交的 Rust 测试文件中已有多行 `assert!(\n    old_ok()\n);`，工作区仅修改中间一行为 `res.is_err()`；同时 Python 仓库存在无任何 `__init__.py` 的 `tests/unit/auth/test_guard.py`
- **THEN** `computeDiffToTestAudit()` MUST 计入该负向断言（`addedNegativeAssertions >= 1`），且对普通 `if res.is_err() {}` 仍计 `0`；`resolvePythonUnittestDottedTestFile()` MUST 解析 `tests.unit.auth.test_guard` 为 `tests/unit/auth/test_guard.py`

### Requirement: Helper 低误报治理（JS 箭头函数与 Python 纯装饰器）
`verifyRedReceiptAtGreen()` 校验新增测试文件外部骨架时 MUST 容忍无副作用、不遮蔽受保护符号、不包裹 RED 块的新增顶层 JS/TS 箭头函数 helper（`const helper = (...) => { ... }` 与表达式体 `const helper = (...) => expr`）以及带白名单纯装饰器的 Python helper（`@staticmethod`、`@classmethod`、`@property`、`@lru_cache`/`@functools.lru_cache`、`@cache`/`@functools.cache`、`@dataclass`/`@dataclasses.dataclass`），同时 MUST 继续严格拦截含 `eval`/`beforeEach`/`skip`/外层符号修改的恶意箭头 helper 以及非白名单/高危 Python 装饰器（`@pytest.fixture`、`@unittest.skip`、`@patch`、带函数调用参数的装饰器）。

#### Scenario: [S4] 合法箭头与纯装饰器 Helper 零误报，恶意 Helper 零漏报
- **WHEN** GREEN 阶段在已录 RED 的 TS/Python 测试文件顶层新增合法 `const makeUser = (id: number) => ({ id, role: 'user' });` 或带 `@staticmethod` / `@functools.lru_cache(maxsize=16)` 的 Python 纯 helper
- **THEN** `verifyRedReceiptAtGreen()` MUST 判定守恒通过（`valid === true`）；而若新增箭头 helper 修改外层受保护符号或含 `eval`/`beforeEach`，或新增 Python helper 带 `@pytest.fixture` / `@unittest.skip` / `@lru_cache(maxsize=evil())`，MUST 判定守恒失败（`valid === false`）

### Requirement: LanguageDriver 表驱动编译型 RED 单目标闭环与诚实能力表
- `src/core/red-receipt/language-drivers.ts` MUST 为全部 8 种内置语言显式声明 `redSpecialization: 'supported' | 'planned'` 与 `autoProbe: 'native' | 'manual-cmd'`（JS/TS、Python、Go、Rust 为 `native`；Java、Kotlin、C#、C/C++ 诚实标注为 `manual-cmd`），并在每个驱动上绑定 `specializeRedCommand` 执行钩子。
- `parseTrustedBaseRedSpecialization()` MUST 通过 `getAllLanguageDrivers()` 统一分发，彻底消除语言硬编码 `if` 链，并严格拦截仓内伪造可执行文件、shell 元字符与危险参数（如 `dotnet --settings`/`-p:`、`mvn -DargLine=`/`-f`/`-s`、`gradle -I`/`-P`/`-D`、`ctest -S`/`--test-dir`/`-O`）。

#### Scenario: [S1] 编译型四工具链安全单目标 RED 特化放行与危险参数阻断
- GIVEN 已在信任库中授权对应基础测试命令（`dotnet test` / `mvn test` / `gradle test` / `ctest`）
- WHEN 调用 `parseTrustedBaseRedSpecialization()` 或 `diagnoseTrustedBaseRedSpecialization()` 传入合法只读单目标过滤参数（`--filter` / `-Dtest=` / `--tests` / `-R`）
- THEN 系统通过对应 `LanguageDriver.specializeRedCommand` 放行并返回 `shell: false` 安全的 `{ exe, args }`；当传入任意危险构建/脚本/配置参数、缺失过滤目标或试图指向仓内伪造二进制时，MUST 严格拒绝。

#### Scenario: [S2] 结构化特化诊断原因透出与真机 dotnet RED 验证
- GIVEN CLI `--red --test` 覆写未通过自动特化
- WHEN 调用 `diagnoseTrustedBaseRedSpecialization()` 或执行非 TTY `specrule verify <id> --red --test ...`
- THEN MUST 返回携带 `driverId`、`reasonCode` 与人类可读 `reason` 的结构化诊断（而非静默 `null`），且绝不在诊断输出中回显危险 shell 元字符；在安装有 `dotnet` SDK 的环境中，真实 C# 项目的 `dotnet test --filter` RED→GREEN 闭环 MUST 通过。

#### Scenario: [S3] 诚实能力表与模块化行数硬帽
- GIVEN 全仓源码与能力文档
- WHEN 校验 `getAllLanguageDrivers()`、`tests/docs-consistency.test.ts` 与 `npm run lint:size`
- THEN 全部 8 个驱动均具备可执行 `specializeRedCommand` 钩子与准确的 `redSpecialization`/`autoProbe` 元数据，且所有模块化文件行数严格 `<= 800` 行。

#### Scenario: [S4] 重型测试长尾并发提速不损覆盖率
- GIVEN 仓库既有 48 个测试套件
- WHEN 对 Top 长尾重型 Git/CLI 测试文件采用独立临时目录局部清理与安全并发执行
- THEN 全仓总测试数与断言数绝不得减少，且无跨用例临时目录冲突或回归。

### Requirement: 完备受信任单文件 RED 特化与裸路径安全展开
`diagnoseTrustedBaseRedSpecialization` MUST 完整支持 `LanguageDriver` 已声明的 `node --test`（含空格/等号 `--test-name-pattern`）、`jest`（仓库 `node_modules/jest` 包边界内）与 `python[3] [-B] -m unittest`（含 `-k` 过滤与 `discover` 基命令特化），并在已授信基命令下安全展开裸仓库内测试文件路径（`--test tests/foo.test.mjs` 等）；`parseSafeTargetedRedCommand` MUST 同步支持空格版 `--test-name-pattern` 并继续在零授信通道阻断 `unittest -k`；所有特化 MUST 走 `shell: false`、规范化 argv 数组直传与原始 `..` / `realpath` 越界拒绝。

#### Scenario [S1]: 合法多语言单文件与裸路径 RED 特化放行与非法注入阻断
- **GIVEN** 仓库已授信 `node --test`、`npx jest`、`python -B -m unittest discover ...`、`cargo test` 或 `go test ./...`
- **WHEN** 用户执行 `--red --test` 传入单文件特化（含空格参数 `--test-name-pattern`、`unittest -k` 或裸相对测试文件路径）或传入 `-e`/`--eval`/`-r`/`--import`/`--loader`/`-c`/`--config`/越界 symlink/shell 元字符
- **THEN** 合法单目标全部返回 `shell: false` 可执行元组，所有注入参数、越界 symlink 与非法目标均 fail-closed 拦截

### Requirement: 真实老代码词法加固、第 3 周 30 次归档防膨胀守卫与多模块 `manual-cmd` 傻瓜化配置建议器
遵循既有 `specrule/specs/spec-engine/spec.md` 不变量，引擎 MUST 在不引入第三方原生/WASM 依赖的前提下保障真实存量代码兼容性与长期使用稳定性：
1. **JS/TS 参数化测试全链路支持（`block-extract.ts` & `test-counter.ts`）**：`locateLiveTestBlockSpans` / `extractTestBlocks` 与 `countTestCases` MUST 同源识别 `it.each(...)('title', fn)`、`test.each(...)('title', fn)`、反引号表驱动 `` it.each`...`('title', fn) `` / `` test.each`...`('title', fn) `` 及 `.concurrent.each` / `.for`，按每个调用保守提取 1 个 RED 块与 1 个用例计数；MUST 严禁将 `describe.each`、`it.skip.each`、`test.skip.each`、`it.todo`、`xit`/`xtest` 计为有效测试块或通过膨胀计数绕过 RED 守恒。
2. **C# 条件编译分支栈大括号平衡（`csharp-lexer.ts`）**：`extractCSharpTypesWithNamespaces` MUST 识别行首 `#if` / `#elif` / `#else` / `#endif` 预处理指令并维护分支栈（各互斥分支均从入栈时的 `entryDepth` 起算，并在 `#endif` 合并），确保两支各含 `{` 时 `#endif` 之后的顶层测试类仍保持 `isNested: false` 并被 `extractCSharpProbeTestClasses` 正确发现，同时继续准确识别真实嵌套类（`isNested: true`）与 4 引号原生字符串。
3. **第 3 周长期膨胀防稀释与只读健康提醒（`spec-index` & `doctor`）**：`querySpecContext` 与 `renderTopInvariantsBanner` MUST 在读时对规范化重复不变量去重并严格遵守行数上限（`<= maxLines`），30 次连续 `archive` 后单次上下文注入必须收敛且 `contractTests` 基线只增不减；`specrule doctor` MUST 对超长活规范（`> 400` 行）或含重复不变量的活规范输出只读 `warn` 提醒，且 `doctor --fix` MUST 绝不自动删改任何活规范正文或不变量。
4. **多模块 `manual-cmd` 傻瓜化配置建议器（`multimodule-advisor.ts`、`runner-detect.ts`、`doctor.ts`）**：当纯只读扫描发现多模块 Maven（非空 `<modules>`）、多子项目 Gradle（`settings.gradle(.kts)` `include`）、多测试项目 C#（`.sln` / 多 `.csproj` / Unity `Assets/Scripts`）或 C/C++ `CMakeLists.txt` 且未配置 `probeCommand` 时，MUST 在 `PROBE_RUNNER_REQUIRED` 报错与 `doctor` 诊断中并列输出可直接复制进 `specrule/config.yaml` 的 `probeTargetDir` + `probeCommand` YAML 候选片段（标注来源文件；单模块与空 `<modules>` 不误报）；MUST 绝不自动写入 `config.yaml`、绝不替用户猜测默认模块、绝不注入 `-q`/`|| exit 0`/`-DskipTests`。

#### Scenario [S1]: JS/TS `it.each` / `test.each`（数组与反引号模板）正确提取 RED 块与计数且排除 `describe.each` / `skip`
- **GIVEN** 包含 `describe.each`、`it.each([[1,2],[3,4]])('[S1] ...', ...)`、`` test.each`a | b\n1 | 2`('[S2] ...', ...) ``、`it.concurrent.each` 及 `it.skip.each` / `test.todo` 的 TS 测试文件
- **WHEN** 调用 `extractTestBlocks` 与 `countTestCases`
- **THEN** 仅提取有效执行测试块（含 `[S1]`、`[S2]` 与 `.concurrent.each` 共 3 块，`countTestCases === 3`），严格排除 `describe.each`、`it.skip.each` 与 `test.todo`。

#### Scenario [S2]: C# `#if`/`#elif`/`#else`/`#endif` 互斥分支开括号不漂移大括号深度，顶层类与真实嵌套类均准确识别
- **GIVEN** C# 文件在首个类的成员方法内包含 `#if DEBUG { #else { #endif }`（两支各含 1 个 `{`），其后声明顶层 `public class RealTest`（内部含真实嵌套类 `public class InnerHelper`）及 4 引号原生字符串内的伪 `partial class`
- **WHEN** 调用 `extractCSharpTypesWithNamespaces` 与 `extractCSharpProbeTestClasses`
- **THEN** `RealTest` 判定 `isNested: false` 并被 `extractCSharpProbeTestClasses` 发现，`InnerHelper` 仍判定 `isNested: true`，4 引号原生字符串内伪声明不触发 `hasPartial`。

#### Scenario [S3]: 30 次连续真实归档第 3 周压测验证上下文读时去重收敛、`contractTests` 单调保留及 `doctor` 膨胀只读提醒
- **GIVEN** 隔离 Git 仓库连续创建并归档 30 个变更，向同一活规范累加需求与部分重复不变量（总行数超过 400 行）并绑定既有 `contractTests`
- **WHEN** 执行 `querySpecContext`、`renderTopInvariantsBanner`、`specrule doctor --json` 与 `specrule doctor --fix --json`
- **THEN** `querySpecContext` 行数严格收敛（`<= 80` 行）且不变量读时去重、`renderTopInvariantsBanner` 严格 `<= 8` 行、既有 `contractTests` 基线完整保留未缩水；`doctor` 输出活规范膨胀/重复不变量 `warn` 提醒，且 `doctor --fix` 严禁修改活规范 `spec.md` 任何字节。

#### Scenario [S4]: 多模块 Maven / Gradle / C# `.sln` / C++ `CMakeLists.txt` 生成只读可复制 `manual-cmd` YAML 片段且单模块不误报
- **GIVEN** 分别构造多模块 Maven（`<modules>` 含 2 个模块）、多子项目 Gradle（`settings.gradle.kts` `include(":app", ":core")`）、多 `.csproj` 解决方案、C++ `CMakeLists.txt`，以及单模块 Maven 与空 `<modules>` 仓库
- **WHEN** 调用多模块建议器并触发 `PROBE_RUNNER_REQUIRED` 或 `specrule doctor`
- **THEN** 4 类多模块/C++ 仓库均返回并列候选的 `probeTargetDir` + 安全 `probeCommand` YAML 片段（标注来源文件、不含 `-q`/`|| exit 0`/`-DskipTests`）且 `specrule/config.yaml` 字节未变；单模块与空 `<modules>` 仓库不误报多模块建议；版本锁与 `CHANGELOG.md` 同步至 `v0.10.5`。

### Requirement: 零依赖多语言词法器五项裂纹止血
`src/core/lexer.ts` MUST 修复 Python 三引号转义截断、Rust/Kotlin 嵌套块注释、Go 原生反引号与 JS/TS `${...}` 模板插值混淆、关键字前导正则误判及 C# 11+ 四引号原始字符串解析，并保持默认 C-family 语义零回归。

#### Scenario [S3]: Python 三引号转义与 Rust/Kotlin 嵌套块注释精确剥离
- **WHEN** 对包含 `"""hello \"\"\" # kept"""` 的 Python 源码以及开启 `nestedBlockComments` 的 Rust/Kotlin `/* outer /* inner */ still */ let x = 1;` 执行词法剥离
- **THEN** Python 保留 `# kept` 不提前截断；Rust/Kotlin 完整剥离嵌套注释并仅保留 `let x = 1;`；默认非嵌套 C-family 下 `/* a /* b */ const x = 1;` 仍保留 `const x = 1;`

#### Scenario [S4]: Go 原生反引号与 JS 模板插值、关键字前导正则及 C# 11+ 四引号原始串解析
- **WHEN** 分别扫描 Go 原生反引号 `` `C:\path\` ``、JS 嵌套模板 `` `a ${ `b` /* c */ } d` ``、`return /a\/b/g` 与 `obj.return / 2`、C# 11+ `""""hello """ // keep""""` 及 Rust `r#"raw"#`
- **THEN** Go 反引号不将 `\` 视作转义；JS 模板正确处理 `${...}` 内嵌套反引号与注释；关键字后正则不误判为除法而成员属性后仍判为除法；C# 四引号原始串保留内部 `// keep` 且 `stripCommentsAndStrings` 不丢失 Rust 原始串后续字符

### Requirement: 多框架断言识别、可扩展配置与多行防篡改守卫
`assertion-scan.ts` MUST 内置支持 Mockito `verify(`、FluentAssertions `.Should().<Method>` 与 JS `expect.assertions`/`expect.soft`/`expect.extend`，支持 `config.yaml#verification.extraAssertionPatterns`（带语法与 ReDoS 防护），对多行断言提取完整平衡括号与链式匹配器；`skeleton-guard.ts` MUST 拦截 `describe`/`context`/`suite` 顶层遮蔽与属性篡改。

#### Scenario [S5]: 内置多框架断言与安全可扩展 extraAssertionPatterns
- **WHEN** 扫描含 Java `verify(repo).save(u)`、C# `res.Should().Be(42)`、JS `expect.soft(x)`/`expect.assertions(1)`/`expect.extend(...)` 或配置了 `verification.extraAssertionPatterns`（含合法模式与恶意 ReDoS/非法正则）的测试文件
- **THEN** 合法内置与自定义断言均准确计数与提取；成员调用 `helper.verify(x)`、孤立 `.Should()` 不误计；非法或灾难性回溯正则被静默忽略且不崩溃

#### Scenario [S6]: 多行平衡括号与链式断言防削弱篡改
- **WHEN** 测试块包含跨行 `expect(\n  actual\n).toBe(expected)` 并在 GREEN 阶段把 `.toBe(expected)` 篡改为 `.toBeDefined()` 或 `.not.toBe(expected)`
- **THEN** `extractAssertionTokens` 提取完整跨行平衡跨度与链式调用，前后 token 严格不一致并触发 RED 守恒阻断；多行 Java `throw\n new AssertionError(...)` 保持零回归

#### Scenario [S7]: skeleton-guard 拦截 describe/context/suite 顶层遮蔽与篡改
- **WHEN** 在 GREEN 阶段于测试块外新增 `const describe = ...`、`function suite() {}`、`context = () => {}` 或 `describe.skip = () => {}`
- **THEN** `hasTopLevelShadowingOrRebinding` 与 `verifyRedReceiptAtGreen` 明确检出并拒绝放行

### Requirement: 多套件结构化 RED 执行计数、Stub 未实现精准分类与轻量化收尾提示
`classifyRedOutput` MUST 汇总全部结构化测试 runner 汇总行执行数（Cargo `test result:`、Vitest/Jest/Pytest/Dotnet/Surefire/TAP/`node:test` 等），仅在全局结构化执行数为 0 且命中零测试模式时判 `Zero tests were executed`（防止测试标题含 `"1 failed"` 伪造计数）；对于占位符作弊拦截，MUST 仅拦截测试本身期望 `not implemented`/`TODO`/`NotImplementedError` 的断言，而不再误杀正常业务断言或未捕获 stub 抛出的 `Error: not implemented`；同时在空 `testCommand` 传 `--test` 成功、Rust `src/*.rs` 追溯缺失及 `sync --split-plan` 时输出单行低噪音行动提示。

#### Scenario [C4]: 多 crate Cargo Workspace 含空套件不误报零测试且纯零测试与伪造标题仍严格阻断
- **GIVEN** 多 crate `cargo test --workspace` 输出（一 crate `0 passed; 20 failed`，另一空 bin `0 passed; 0 failed`），对比全仓仅 `0 passed; 0 failed` 或测试标题伪造 `"1 failed"` 但实际 0 执行的输出
- **WHEN** 调用 `classifyRedOutput(output, 101)`
- **THEN** 多 crate 真实失败被判定为 `strong`（`failedCount >= 20`）；全零执行与标题伪造均被判定为 `invalid`（`Zero tests were executed during RED run.`）

#### Scenario [C5]: 精准区分占位符期望作弊（invalid）与 stub 抛出 `not implemented`（strong/weak）
- **GIVEN** ① 测试明确 `toThrow('not implemented')` / `Expected: Error: TODO`；② `node:test` 业务断言失败且 stub 抛出 `Error: not implemented`（伴随真实 `AssertionError`）；③ 无业务断言的纯未捕获 `Error: not implemented` / `NotImplementedError` stub 抛错
- **WHEN** 调用 `classifyRedOutput(output, 1)`
- **THEN** 场景 ① 严格判 `invalid`；场景 ② 判 `strong` 不误杀；场景 ③ 判 `weak`（合法 stub 阶段 RED，不虚标为 `strong`）

#### Scenario [C6]: 空 `testCommand`、Rust 内联测试追溯缺失与 `--split-plan` 输出单行指引
- **GIVEN** `verification.testCommand: ""` 仓以 `--test` 验证通过、Rust 改动仅在 `src/lib.rs` 含内联测试导致 `SCENARIO_TRACE_INCOMPLETE`、以及执行 `sync --split-plan`
- **WHEN** 运行对应 CLI 流程
- **THEN** 分别输出建议持久化 `verification.testCommand`、将 `@spec` 测试置于 `tests/` 与优先使用 `--plan -` 的单行提示，且不改变任何既有门禁判定或退出码

### Requirement: L1 Git Guard Husky 调度器真实性校验与 `.husky/` 边界守恒（D1 / D2）
系统 MUST 在 `getGitGuardStatus`、`installGitGuard({ husky: true })` 与 `runDoctorChecks` 中核验 `core.hooksPath` 指向目录内的 `pre-commit` 调度器为真实非符号链接文件（POSIX 另需具备可执行位）；同时 `.husky/**` MUST 被 `isProductionSourcePath` 识别为非生产文件，且继续留在 `--refresh-review` 敏感文件保护集中。

#### Scenario [S1]: Husky v9 缺失 `.husky/_/pre-commit` 时拒绝假绿，补齐真实调度器后恢复激活
- **WHEN** 仓库配置 `core.hooksPath=.husky/_` 且 `.husky/_/pre-commit` 不存在（或为空/`exit 0` 假桩/符号链接/POSIX 无执行位）时调用 `installGitGuard({ husky: true })` 或在 `.husky/pre-commit` 已含 SpecRule 托管块后调用 `getGitGuardStatus` / `runDoctorChecks`
- **THEN** 绝不返回 `active` / `installed: true`，而是返回 `status: 'inactive-missing-dispatcher'`、`installed: false` 与 `npx husky` 修复提示（`doctor` 输出 `warn`）；未执行 `--husky` 安装前 `getGitGuardStatus` 保持保守返回 `skipped-custom-hooks-path`（`installed: false`）；当真实可执行调度器存在时返回 `installed`/`active` 与 `installed: true`

#### Scenario [S2]: `.husky/**` 归为非生产路径且仍受 `--refresh-review` 敏感快照拦截
- **WHEN** 检查 `.husky/_/pre-commit` 与 `.husky\pre-commit` 的生产路径分类，并在评审后修改 `.husky/pre-commit` 触发 `--refresh-review`
- **THEN** `isProductionSourcePath` 返回 `false`，且 `--refresh-review` 仍抛出 `REVIEW_REFRESH_DENIED`

### Requirement: 双 TTY 交互信任门禁与未覆盖活规范 CLI 摘要折叠（D3 / D7）
所有交互式 `[y/N]` 信任提示与 `probeCommand` 自动信任分支 MUST 统一经 `canPromptInteractive` 校验 `process.stdin.isTTY && process.stdout.isTTY`（且非 `--json`/`--yes`）；CLI 人类可读输出中的 `UNCOVERED_SPEC_REQUIREMENT` MUST 折叠去重为单行摘要指向 `.review-brief.md`，同时保留 `findUncoveredSpecWarnings` 与 `--json` 原语义。

#### Scenario [S3]: stdout 管道重定向或非双 TTY 时拒绝挂起并立即 fail-closed（exit 3）
- **WHEN** `stdin.isTTY` 为真但 `stdout.isTTY` 为假（或处于 `--json` / 非 TTY 子进程）且命令未授信时调用 `canPromptInteractive` 或执行 `verify` / `finish`
- **THEN** `canPromptInteractive` 返回 `false`，CLI 不进入 `readline` 阻塞而立即以 `exit 3`（`VERIFY_COMMANDS_UNTRUSTED`）退出

#### Scenario [S7]: CLI 将多条 `UNCOVERED_SPEC_REQUIREMENT` 折叠为单行能力摘要并保留 JSON/brief 完整性
- **WHEN** 多个共享目录前缀的活规范经 `findUncoveredSpecWarnings` 产出标准格式 `UNCOVERED_SPEC_REQUIREMENT: touched files match living spec "<cap>" (...)` 告警并传入 `formatUncoveredSpecWarningsForCli`（同时混入其他格式告警）
- **THEN** 仅将匹配 `^UNCOVERED_SPEC_REQUIREMENT:` 且含 `living spec "<cap>"` 的条目折叠为 1 行去重摘要（包含 `UNCOVERED_SPEC_REQUIREMENT`、命中能力名与 `.review-brief.md` 或 `specrule context` 提示），不匹配条目原样透传，且 `findUncoveredSpecWarnings` 仍返回完整明细数组

### Requirement: 辅助函数声明点 LHS 零逃逸豁免、Rust `#[allow(...)]` 白名单与底层网络/密码学窄信号（D5 / D6）
`stripBenignAdditiveHelpers` 与 `isHelperBodySafe` MUST 在零逃逸前提下豁免纯辅助函数内的单标识符声明点 LHS 与函数签名顶层默认参数 LHS，并允许剥离紧邻 Rust 辅助函数的纯 lint `#[allow(...)]` 属性；`hasStrictRiskSignal` MUST 对底层原生 Socket 监听与 Rust 密码学原语精准升档 `STRICT` 而不误伤日常 CRUD。

#### Scenario [S4]: 纯测试辅助函数内的 Rust `let` / `#[allow(clippy::...)]` 与 TS 默认参数在 GREEN 守恒中被安全放行
- **WHEN** GREEN 阶段新增含同名局部变量声明（`let sig = ...; let mut body = ...;`）与 `#[allow(clippy::too_many_arguments)]` 的 Rust 辅助函数，或含默认参数（`function jsonResponse(body: unknown, status = 200)`）的 TS 辅助函数
- **THEN** `computeOutsideSkeleton(..., { ignoreNewSafeImports: true })` 完整剥离该纯辅助函数且与 RED 骨架保持一致

#### Scenario [S5]: 红队对抗向量（RHS 藏写、调用实参赋值、块逃逸、闭包写、指针解引用写、Rust 危险属性堆叠）全部被拦截
- **WHEN** 辅助函数包含初始化 RHS 写保护变量、默认参数表达式藏写、`foo(status = 1)` 调用实参赋值、块作用域后/二次裸赋值、闭包写外层、Rust `*p = 0` 解引用写，或 `#[test]`/`#[cfg(...)]`/`#[allow(dead_code), ctor::ctor]`/`#![allow(...)]` 等属性
- **THEN** `stripBenignAdditiveHelpers` 拒绝剥离该辅助函数，`computeOutsideSkeleton` 与 RED 骨架失配（触发 `RED_RECEIPT_INVALID`）

#### Scenario [S6]: 底层原始 Socket 监听与 Rust 密码学原语精准触发 `STRICT`，日常 CRUD 不误报
- **WHEN** 生产 diff 新增 `TcpListener::bind`、`UdpSocket::bind`、`net.Listen`、`TlsAcceptor`、`SslContext`、`subtle::ConstantTimeEq`、`ring::hmac` 或 `hmac::` 调用，对比常规 Express/CRUD 或 `http.createServer`
- **THEN** 前者 `hasStrictRiskSignal` 返回 `true`，后者返回 `false`

### Requirement: Wave 0 RED Conservation Destructuring & Local Scope Precision
`verifyRedReceiptAtGreen` 在审查新增 JS/TS 测试块时，MUST 将语言保留关键字与正则标志排除在外部受保护符号集之外，放行合法的数组解构声明与真正局部作用域循环/顶层 `let` 绑定，同时严禁放过对外部共享状态或内层块外同名变量的真实篡改。

#### Scenario [S1]: 新增测试块数组解构放行且保留外部下标篡改拦截
- **WHEN** 新增测试块使用 `const [a, b] = ...` 或 `let [x, y] = ...` 解构声明
- **THEN** `verifyRedReceiptAtGreen` 放行且不误报 `mutates protected symbol "const"`；但若新增测试块改写外部 `SHARED[0] = 99`，仍必须阻断

#### Scenario [S2]: 局部循环与顶层 let 放行且保留外部变量篡改拦截
- **WHEN** `outsideSkeleton` 含 `/.../i` 正则标志或外部变量，新增测试块使用 `for (let i = 0; i < 3; i++)` 或块顶层 `let local = 0; local++`
- **THEN** 守恒校验放行；但若直接改写未在块顶层声明的外部变量（含 `if (true) { let outer = 0; } outer = 99` 逃逸模式），仍必须阻断

### Requirement: Black-Box CLI Probe Entrypoint Recognition
`probeReferencesProdCode` MUST 识别通过 `child_process` 真实拉起当前仓库 `package.json#bin` 实文件的黑盒 CLI 探针，并严禁注释、未调用子进程的纯字符串或无关命令绕过。

#### Scenario [S3]: 黑盒 CLI 探针白名单放行与伪造拒收
- **WHEN** 探针导入 `child_process` 并使用 `spawn`/`spawnSync`/`execFileSync` 调用仓库 `package.json#bin` 声明的真实 CLI 文件
- **THEN** `probeReferencesProdCode` 返回 `true`；仅注释提及、无 `child_process` 调用或仅运行 `node -e` 时仍返回 `false`

### Requirement: MCP Primary Git Branch Config Symlink Fail-Closed Parity
`McpToolExecutor` 在 Git 仓主路径发现工作区根时，MUST 对 `specrule/` 与 `specrule/config.yaml` 执行与非 Git 回退路径等价的 `lstatSync` 非软链与 `anchorBaseReal` 边界校验。

#### Scenario [S4]: Git 仓内软链 config.yaml 外逃阻断
- **WHEN** Git 仓内 `specrule/config.yaml` 为指向外部文件的符号链接
- **THEN** MCP 只读与受控写工具均返回 `E_NOT_INITIALIZED` 而非放行读取

### Requirement: ESM 无分号导出变量边界精确识别（W3-A1）
`extractExportedVarDeclNames` 在遇到顶层（非括号内）换行且上一 token 非续行运算符时必须终止当前 `export const/let/var` 语句，防止将下一行未导出声明误判为已导出，同时完整保留合法多行逗号导出与续行表达式。

#### Scenario [S1]: 无分号模块后续未导出变量不被误判为已导出
- **WHEN** 模块源码包含 `export const a = 1\nconst b = 2, realMissing = 3` 且测试静态导入 `realMissing`
- **THEN** `matchesAnyStaticEsmImportBinding` 确认 `realMissing` 尚未导出并返回 `true`；同时合法多行导出 `export const a =\n  1,\n  b = 2` 仍准确识别 `a` 与 `b` 为已导出

### Requirement: RED→GREEN 新增 JS/TS 测试块的嵌套解构、容器原地变异与属性删除防线（W3-A2）
`collectDeclaredNamesFromPattern` 必须解包圆括号并按深度-0 `:` 与 `=` 拆分对象属性键值与默认值，阻断 `({ a: ({ b: shared }) } = obj)`、`([shared] = [0])` 与 `({ [cond ? 1 : 2]: shared } = obj)` 绕过；`verifyRedReceiptAtGreen` 必须拦截新增 JS/TS 测试块对外部共享符号的容器原地变异调用（`push`/`pop`/`shift`/`unshift`/`splice`/`sort`/`reverse`/`fill`/`copyWithin`/`set`/`add`/`delete`/`clear`）与 `delete <sym>.prop` / `delete <sym>[k]`，且对块内局部遮蔽变量零误杀。

#### Scenario [S2]: 嵌套解构赋值、共享容器原地变异与 delete 属性攻击均被守恒门禁拦下且局部容器操作零误杀
- **WHEN** 新增 JS/TS 测试块尝试 `({ a: ({ b: shared }) } = obj)`、`({ [cond ? 1 : 2]: shared } = obj)`、`SHARED_LIST.splice(0, 99)`、`SHARED_MAP.clear()` 或 `delete SHARED_OBJ.flag`
- **THEN** `findOuterBareMutationInJsBlock` 与 `verifyRedReceiptAtGreen` 全部精准拦截（返回无效）；而测试块内声明的局部数组 `const localArr = []; localArr.push(1)` 与只读方法调用正常放行

### Requirement: 跨进程文件锁损坏锁快速回收与无覆盖安全回滚（W3-A6）
`withFileLock` 必须对已过最小写入窗口（`staleCorruptMinAgeMs`，默认 `min(2000ms, stalePidMinAgeMs)`）的空/损坏 JSON 锁文件执行安全回收，避免单字节损坏锁导致后续等待者在 5s 内集体 `TRUST_LOCK_TIMEOUT`；回收或释放锁校验失败需回滚时严禁使用覆盖式 `renameSync`，必须以独占 `wx` 仅在目标锁不存在时恢复，确保绝不覆盖并发新获取者的活锁。

#### Scenario [S3]: 超过最小写入窗口的损坏锁自动回收且高并发 12 进程零丢失、零误覆盖
- **WHEN** 存在超过 2.5s 的单字节损坏锁 `{`（仍小于 30s `staleHardAgeMs`），或并发进程争抢 `withFileLock`
- **THEN** `withFileLock` 在默认 5s 超时内成功回收损坏锁并执行临界区；且锁释放/回收路径不存在覆盖式 `renameSync` 回滚

### Requirement: C# 条件编译死分支掩码、Rust 假参数化拦截与永真负向断言防绕过（W3-A3/A4/A5）
`maskCSharpCommentsAndStrings` 必须通过嵌套感知 `#if`/`#elif`/`#else`/`#endif` 栈掩码确定性死分支（`#if false`、`#if !true`、`#if true ... #else`），同时保留未定符号分支（如 `#if DEBUG`）；Rust 参数化检测必须拒绝明显空迭代器（`[]`、`&[]`、`vec![]`、`0..0`、`std::iter::empty()`）并精确统计内联数组/切片/整数范围表行数；Rust `assert!` 负向断言计数必须遵守布尔优先级（`||` 需全部分支为负向，`&&` 任一合取项为负向）。

#### Scenario [S4]: C# `#if false` 死代码被掩码且 Rust 空循环与 `|| true` 永真式均无法绕过计数
- **WHEN** 扫描 C# `#if false\nclass Fake {}\n#endif`、Rust `for _ in [] { assert!(false); }` / `0..0` / `[(1,1),(2,2),(3,3)]`，以及 `assert!(res.is_err() || true)` / `assert!(matches!(x, Err(_)) || true)`
- **THEN** `Fake` 被掩码而 `#if true` 存活分支保留；Rust 空迭代器返回 `hasParameterized=false` / `effectiveCases=0` 而 3 行内联表返回 `effectiveCases=3`；`|| true` 永真式负向计数为 `0` 而 `res.is_err() || other.is_err()` 与 `res.is_err() && ...` 正常计数

### Requirement: Quick 自动升格活规范能力域推断与归档日期去重（W3-B1/B2）
`quick --close` 因命中风险域自动升格为 `full` 时，若改动生产文件唯一命中 1 个本地可写活规范能力域（排除只读 `store:*` 与仅护栏匹配），必须复用该能力域生成 `specs/<capability>/spec.md` 而非生成临时 `<changeId>` 垃圾活规范；`archiveChange` 与 `findArchivedChangeDir` 遇到已带 `YYYY-MM-DD-` 前缀的 `changeId` 时不得重复拼接双日期前缀。

#### Scenario [S5]: Quick 自动升格复用到唯一匹配的活规范能力域且带日期前缀变更不产生双日期归档目录
- **WHEN** 命中已归档 `ledger-core` 活规范的 `src/ledger.mjs` 触发 `quick` 自动升格，且变更 ID 为 `2026-12-28-calc-bonus`
- **THEN** 升格创建的增量规范路径为 `specs/ledger-core/spec.md`（而非 `specs/2026-12-28-calc-bonus/spec.md`），归档目录名为 `2026-12-28-calc-bonus`（而非 `2026-12-28-2026-12-28-calc-bonus`）且 `findArchivedChangeDir` 可准确反查

### Requirement: Rust 虚拟工作区免审 RED 专项白名单与只读 `--no-fail-fast`
`specializeRustRed` MUST 在省略 `-p`/`--package` 时通过 `listSafeCargoWorkspaceMembers` 验证位于仓内非软链 Cargo 工作区成员 `tests/<stem>.rs` 或 `tests/<stem>/main.rs` 下的 `--test <stem>` / `--test=<stem>` 目标，并允许 `--` 之前的只读 `--no-fail-fast` 标志（不计入目标数量）；当 `-p`/`--package` 出现（无论在 `--test` 之前或之后）时，MUST 严格限定在该包目录内校验且不得与另一 `-p` 冲突。

#### Scenario [S1]: 虚拟工作区多成员 `--test` 与 `--no-fail-fast` 正向放行
- **GIVEN** 一个无根 `[package]`、含多个非软链成员 crate（`crates/a`、`crates/b`）的 Rust 虚拟工作区，基线命令为 `cargo test`
- **WHEN** 调用 `specializeRustRed` 校验 `cargo test --no-fail-fast --test alpha_tests --test=beta_sub` 与 `cargo test --test alpha_tests -p pkg-a`
- **THEN** 均返回 `matched: true` 且保留原参数透传给仓外系统 `cargo`

#### Scenario [S2]: 软链、排除成员、跨包错配、孤立 `--no-fail-fast` 与非法参数 fail-closed 拦截
- **GIVEN** 同一工作区另含 `exclude` 成员、仓外软链成员、软链 `tests/` 目录与软链测试文件
- **WHEN** 提交 `cargo test --no-fail-fast`（无目标）、`cargo test --test alpha_tests -- --no-fail-fast`、`cargo test --workspace --test alpha_tests`、`cargo test --test excluded_test`、`cargo test --test symlinked_test`、`cargo test --test beta_sub -p pkg-a`、`cargo test -p pkg-a --test beta_sub`、`cargo test -p pkg-a --test alpha_tests -p pkg-b`、`cargo test --test=`
- **THEN** 全部返回 `matched: false`（分别命中 `MISSING_FILTER_TARGET`/`DISALLOWED_FLAG`/`INVALID_TEST_TARGET`），绝不放行越界或软链逃逸

### Requirement: Spoof-Resistant HTTP 4xx/5xx Negative Coverage, Verified 1-Hop Helpers & Clean Prod Diff
`computeDiffToTestAudit` in `src/core/traceability/diff-audit.ts` MUST pass `--no-ext-diff --no-textconv` on every `git diff` invocation and strip production comments/strings before counting `addedThrowOrGuardLines`. `countRustExtraNegativeAssertions` in `src/core/traceability/rust-neg-assert.ts` MUST reject Rust tautologies (`assert_eq!(Err(1), Err(1))`, `assert_ne!(Ok(1), Ok(2))`, `assert_eq!(400, 400)`, `assert_ne!(r.status, 200)`, `assert!(r.status == 400 || true)`). Multi-language negative coverage MUST recognize spoof-resistant HTTP 4xx/5xx status assertions (requiring BOTH a status context expression AND an HTTP 4xx/5xx literal or standard HTTP 4xx/5xx constant, never bare `400`) across Rust/JS/TS/Python/Go/Java/C#, plus verified same-file 1-hop helper calls (`helper(&r, 400)`) ONLY when the same file defines `helper` with a real status assertion on that parameter.

#### Scenario [S1]: Counts real HTTP 4xx/5xx negative assertions and verified 1-hop helpers while rejecting tautologies and unverified/bare spoofs
- **WHEN** Rust/JS/TS/Python/Go tests assert HTTP `400`/`405`/`500` or `StatusCode::BAD_REQUEST` directly or via a verified same-file helper (`fn assert_error_json(r: &Resp, status: u16) { assert_eq!(r.status, status); }`), contrasted against tautologies (`assert_eq!(Err(1), Err(1))`, `assert_ne!(Ok(1), Ok(2))`, `assert_eq!(400, 400)`, `assert_ne!(r.status, 200)`, `assert!(r.status == 400 || true)`), empty decoy helpers, bare `400`, and commented-out `// throw new Error()` in prod code
- **THEN** real HTTP 4xx/5xx assertions and verified helper calls increment `addedNegativeAssertions`, while tautologies, empty decoy helpers, bare `400`, and commented prod throws count as `0`

### Requirement: Advisory Read-Only Near-Duplicate Invariant Hygiene Check
`inspectLivingSpecsHygiene` in `src/commands/doctor-spec-index.ts` MUST detect conservative near-duplicate invariants within a living spec (exact match after stripping repeated trailing parenthetical notes `(...)`/`（...）` and terminal punctuation, OR exact `;`/`；`-clause containment for invariants `>= 16` chars) and report `nearDuplicateInvariants` as a read-only `warn` advisory without ever auto-mutating living specs under `doctor --fix`.

#### Scenario [S2]: Flags near-duplicate invariants as read-only warn without false positives on distinct invariants
- **WHEN** a living spec contains two invariants differing only by trailing `（沿用既有活规范）。` or where a shorter `>=16`-char invariant's semicolon clauses are a strict subset of another invariant in the same spec
- **THEN** `inspectLivingSpecsHygiene` returns `status: 'warn'` with `nearDuplicateInvariants > 0` while distinct invariants remain `status: 'ok'` with `nearDuplicateInvariants === 0`

### Requirement: Strict `.probes/` Path Targeting in Probe Command Reuse Audit
`assertProbeCommandNotReusingOrdinaryTestCmd` in `src/core/probe-runner/static-audit.ts` MUST NOT allow raw `path.basename(p)` substring matches (`--testNamePattern=__sr_probe_...`, `pytest tests/__sr_probe.py`) to bypass ordinary test command reuse protection when `mountedCount === 0`; commands MUST explicitly target the change's `.probes` directory (or `cd` into `.probes` paired with a probe target).

#### Scenario [S3]: Blocks basename-only test filters and non-probes paths while permitting genuine `.probes/` commands
- **WHEN** `mountedCount === 0` and a probe command runs `npm test -- --testNamePattern=__sr_probe.test.ts` or `pytest tests/__sr_probe.py` against ordinary `testCommand`
- **THEN** `assertProbeCommandNotReusingOrdinaryTestCmd` throws `PROBE_INVALID`, while `npx vitest run specrule/changes/c1/.probes/__sr_probe.test.ts` and `cd specrule/changes/c1/.probes && pytest __sr_probe.py` succeed

### Requirement: Cargo Doc-Tests Zero-Test Alignment and `--workspace` Native Probe Bypass
`verifyCargoProbeExecution` in `src/core/probe-runner/rust-probe.ts` MUST cleanly handle stdout-only `Doc-tests` 0-test summary surplus in separated-stream alignment while staying fail-closed on non-zero/non-Doc-tests mismatches. `planRustProbeRunner` MUST bypass configured `cargo test --workspace` / `--all` commands when single-crate native `cargo test -p <pkg> --test <stem>` execution is available.

#### Scenario [S4]: Aligns stdout-only Doc-tests 0-test surplus fail-closed and prefers native single-crate runner over `--workspace`
- **WHEN** separated Cargo stdout includes a trailing `Doc-tests <crate>\nrunning 0 tests\ntest result: ok. 0 passed...` block not present in stderr (vs a non-Doc-tests surplus block), or `config.yaml` configures `probeCommand: "cargo test --workspace"` for a valid single workspace member
- **THEN** `verifyCargoProbeExecution` passes ONLY for the genuine Doc-tests 0-test surplus (still rejecting non-Doc-tests surplus and 0-test probes), and `planRustProbeRunner` selects `runnerKind: 'native'` with `-p <member> --test <stem>`

### Requirement: Same-Language-Family Alias Retention and Gate A Short-Circuit on Verify
`filterLegacyCapabilityAliases` and `isPlausibleRetiredPath` in `src/core/spec-index/store-sync.ts` MUST retain retired/migrated aliases within the same language family (`js/jsx/mjs/cjs/ts/tsx/mts/cts`, `py/pyi`, `c/h/cc/cpp/cxx/hh/hpp/hxx`) while continuing to drop cross-language illustrative prose paths. `verifyChange` in `src/core/verifier.ts` MUST short-circuit Gate B command execution whenever Gate A fails (`!validation.valid`), clearing any stale `verifiedFingerprint` and writing `Spec Validation: FAIL` evidence.

#### Scenario [S5]: Preserves JS->TS language-family aliases and skips Gate B when Gate A fails
- **WHEN** a capability migrates `src/auth.js` -> `src/auth.ts` alongside an illustrative prose path `src/Fake.java`, or `verifyChange` runs on a change with a Gate A spec validation error and a configured slow/marker test command
- **THEN** `src/auth.js` is retained as a valid alias while `src/Fake.java` is dropped, and `verifyChange` returns `allPassed: false` with `commands: []` without executing Gate B, clears `verifiedFingerprint`, and writes `Spec Validation: FAIL`

### Requirement: Tail-Only Cargo Doc-Tests Zero-Test Alignment
`verifyCargoProbeExecution` in `src/core/probe-runner/rust-probe.ts` MUST only mark `pendingDocTest` when `pendingRunning === null`, reset `pendingDocTest` on any non-Doc-tests target line or block completion, and in separated-stream alignment strip `isStdoutDocTest` zero-test blocks ONLY from the strict tail of `stdoutBlocks` (never filtering middle blocks so a 0-test probe interleaved with a passing doc-test cannot be disguised as PASS).

#### Scenario [S1]: Rejects mid-stream Doc-tests interleaving spoofs while still passing genuine trailing Doc-tests 0-test surplus
- **WHEN** Cargo separated stdout has `[smoke(1/1), Doc-tests header + probe(0/0), doc-test(1/1)]` vs `[smoke(1/1), probe(2/2), trailing Doc-tests(0/0)]`
- **THEN** the mid-stream spoof returns `ok: false` while the genuine trailing Doc-tests 0-test block returns `ok: true`

### Requirement: Sequential CWD-Tracked Per-Subcommand Probe Command Reuse Guard
`assertProbeCommandNotReusingOrdinaryTestCmd` in `src/core/probe-runner/static-audit.ts` MUST sequentially track `cwdState` (`root` | `changeDir` | `probesDir`) across `cd`/`chdir`/`pushd`/`set-location`/`sl` subcommands, collapse whitespace and unwrap `env`/`cross-env`/`cmd /c` wrappers when matching ordinary verification commands, remove whole-command early return on decoy non-test subcommands (such as `ls .../.probes`), validate every subcommand matching an ordinary command independently against `.probes/` targeting, and allow legitimate `cd specrule/changes/<id> && npx vitest run .probes`.

#### Scenario [S2]: Blocks decoy ls/cd-back/wrapper ordinary-command bypasses while permitting `cd specrule/changes/<id> && <runner> .probes`
- **WHEN** `mountedCount === 0` and probe commands execute `ls specrule/changes/c1/.probes && npm test`, `cd specrule/changes/c1/.probes && cd ../../../.. && node -e "/* __sr_probe_adv.test.ts */" && npm test`, `npm  test`, `env npm test`, `cmd /c npm test`, vs `cd specrule/changes/c1 && npx vitest run .probes`
- **THEN** all five bypasses throw `PROBE_INVALID`, while `cd specrule/changes/c1 && npx vitest run .probes` succeeds

### Requirement: Anti-Spoof HTTP Status Context & 1-Hop Helper Verification
`http-neg-assert.ts` MUST reject logical/negation/branch/arithmetic operators inside `isHttpStatusContextExpr` (and `not in` in Python `pyInRe`), require 1-hop helper verification to assert a distinct member/method status expression whose receiver is neither `paramName` nor a locally constructed dummy literal initialized from `paramName`, ignore dead `if false` / `if False:` branches, exclude `.method(` calls from free-function helper matching, and restrict supertest `.expect(4xx)` chaining strictly to JS/TS test files.

#### Scenario [S3]: Rejects Python `not in`/`not ==`, boolean/ternary tautologies, self-tautology/dummy/dead-branch helpers, and method/mock collisions
- **WHEN** tests run `assert resp.status_code not in (400, 404)`, `assert not resp.status_code == 400`, `assert True or resp.status_code == 400`, `expect(res.status || 400).toBe(400)`, `expect(res.status === 200 ? 400 : 400).toBe(400)`, `assert_eq!(if r.status == 200 { 400 } else { 400 }, 400);`, `fn spoof(status_code: u16) { assert_eq!(status_code, status_code); }`, `fn fake(expected: u16) { let d = Dummy { status: expected }; assert_eq!(d.status, expected); }`, `fn dead(r: &Resp, s: u16) { if false { assert_eq!(r.status, s); } }`, non-JS `mock.expect(400)`, or `res.status(400)` colliding with free `fn status(code: u16)`
- **THEN** all of the above count as `0`, while genuine `fn assert_error_json(r: &Resp, status: u16) { assert_eq!(r.status, status); }` calls with `400`/`405` still count accurately

### Requirement: Multi-Line Attribute Nesting and Spaced/Conditional Rust Skip Detection
`scanScenarioTraceability` in `src/core/traceability/scenario-scan.ts` MUST recognize `#[ ignore ]` (whitespace inside brackets) and `#[cfg_attr(..., ignore)]` in `SKIP_DECL_REGEX`, and MUST track `()`/`[]` bracket depth up to 16 lines forward after test attributes so trailing skip attributes after multi-line `#[allow(\n  dead_code\n)]` attributes are caught.

#### Scenario [S4]: Catches trailing `#[ignore]` after multi-line `#[allow(...)]`, spaced `#[ ignore ]`, and `#[cfg_attr(..., ignore)]`
- **WHEN** Rust tests place `#[ignore]` after a multi-line `#[allow(\n  dead_code\n)]`, or use `#[ ignore ]` or `#[cfg_attr(feature = "ci", ignore)]`
- **THEN** `scanScenarioTraceability` marks all of them `skipped: true` and lists them in `skippedIds`

### Requirement: Guardrail Blank-Line Boundary, Colon Typo Heading, and Semantic Parenthetical Preservation
`delta-merger.ts` MUST reject colon-suffixed near-miss headings (`## REMOVED Invariants:`) and stop `invariantBlockHasGuardrail` at blank lines so unrelated EOF guardrails never block removing a distinct final prose invariant. `doctor-spec-index.ts` MUST only strip boilerplate/meta parenthetical suffixes (e.g. `（沿用既有活规范）`, `（纯 std）`, `(inherited)`, `(legacy)`) during near-duplicate checks so distinct semantic parentheticals like `(anonymous)` vs `(authenticated)` or `(<= 100ms)` vs `(<= 500ms)` are never falsely warned.

#### Scenario [S5]: Rejects `## REMOVED Invariants:`, allows removing final prose invariant before EOF guardrail, and preserves distinct semantic parentheticals
- **WHEN** a delta uses `## REMOVED Invariants:`, or removes the last plain prose invariant in a spec that has a standalone EOF `<!-- specrule-forbid -->` separated by a blank line, or a living spec has two invariants differing by `(anonymous)` vs `(authenticated)`
- **THEN** `## REMOVED Invariants:` fails closed with error, removing the unrelated final prose invariant succeeds while preserving the EOF guardrail, and `(anonymous)` vs `(authenticated)` stays `status: 'ok'`

### Invariant: 确定性验证与指纹缓存绝不可因快速改写、异常配置或前置失败产生假通过或静默状态污染，且全链路 SDD×TDD 既有契约必须 100% 保持兼容。

### Invariant: 零外部原生/WASM 依赖，词法与多语言增强绝不得破坏既有 JS/TS/Python 全部 91 项单测与既有 RED 守恒/契约防删/探针硬上限门禁。

### Invariant: `updateSpecIndex` 纳入场景追踪测试文件时绝不得绑定不存在的幽灵文件或跨越子项目边界，且 `recordRedReceipt` 在未显式传入测试文件时必须保留既有全量扫描兼容行为。

### Invariant: 任何升档、能力名归一化、Docstring 追溯、卸载清理与陈旧提示增强都绝不能静默绕过 TDD RED/STRICT 探针门禁、绝不能发生路径穿越或误删用户非受控文件

### Invariant: 全链路命令信任、TDD RED 不可逆守恒、适配器路径围栏与零跟随指纹不得在任何 CLI 入口或跨平台文件系统上退化绕过

### Invariant: 零误伤体验优化绝不降低既有安全围栏（零信任拒止、19 项 Y1 防篡改、仓内任意深度软链拦截与 STRICT 探针硬门保持 100% 生效）

### Invariant: 零静默绕过且不破坏既有 4 语言特化与跨平台安全边界
- 新增编译型 `LanguageDriver` 特化 MUST 严格限定为只读单目标过滤参数（`shell: false`、系统 PATH 仓外可执行文件解析），绝不得削弱既有 Vitest / Cargo / Pytest / Go 的信任守卫、`node_modules` 外部符号链接阻断、或跨 Windows/macOS/Linux 原生运行契约。

### Invariant: 单文件 RED 特化绝不绕过 `shell: false` 与 `realpath` 仓库边界校验，且活规范双向护栏（`forbid`/`require`）在注释剥离态执行并严禁作用域覆盖 `specrule/` 或测试文件自身。

### Invariant:
- 参数化测试提取与计数 MUST 保守且绝不放水（禁止将 `describe.each`/`skip`/`todo` 计为有效测试）；多模块 `manual-cmd` 建议器与活规范膨胀提醒 MUST 严格只读（绝不自动写入 `config.yaml`、绝不替用户选择模块、绝不删改任何活规范 `Invariant` 或 `contractTests` 基线）。

### Invariant: `classifyRedOutput` 绝不得被测试名称中的伪造失败字样欺骗，对 0 测试执行、语法错误与显式期望 TODO/not implemented 的占位作弊必须保持 fail-closed 拦截。

### Invariant: 任何防误报豁免（`helper-strip.ts`、`NON_PRODUCTION_PATTERNS`、CLI 摘要折叠）MUST NOT 削弱 RED 守恒防篡改语义、`--refresh-review` 敏感文件保护、Husky L1 真实拦截校验或非双 TTY fail-closed 信任门禁。

### Invariant: 跨进程文件锁严禁降级为无锁写或覆盖他人活锁；所有词法/守恒加固必须保持既有 8 语言测试与合法局部重构零误杀。

### Invariant: `specializeRustRed` 仅允许仓内非软链成员及非软链 `tests/` 路径；`--no-fail-fast` 永不计作过滤目标且永不在 `--` 后放行；显式 `-p`/`--package` 永不跨包回退。

### Invariant: 负向 HTTP 断言与 1-hop 辅助函数识别必须严格防伪：绝不计入裸 `400`、字面量永真式（`assert_eq!(400, 400)`/`assert_eq!(Err(1), Err(1))`）、弱反向 `!= 200` 或未在同文件函数体内真实断言状态码的空壳 helper。

### Invariant: Gate A 失败短路 Gate B 必须同步清除 `.specrule.yaml` 中既有 `verifiedFingerprint` 并写入 `Spec Validation: FAIL` 证据，绝不可遗留陈旧假绿凭证。

### Invariant: `verifyCargoProbeExecution` 分离流兜底仅允许从严格尾部剥离 `0/0/0` `Doc-tests` 块，严禁过滤中段块或允许 0-test 探针借 doc-test 冒充通过。

### Invariant: `assertProbeCommandNotReusingOrdinaryTestCmd` 必须逐段校验每条普通验证命令子句及其顺序 `cwdState`，严禁借 `ls`/`cd` 回退/空白或包装器命令绕过 `.probes/` 约束。
