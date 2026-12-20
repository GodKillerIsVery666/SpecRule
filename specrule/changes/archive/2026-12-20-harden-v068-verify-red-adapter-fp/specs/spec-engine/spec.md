# Delta Spec: spec-engine

## ADDED Requirements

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

### Requirement: Symlink & Junction Containment for Adapter Installation
`installToolAdapters` 在创建目录、写入技能/命令/Hook/规则/指令/协议清单及 `.gitignore` 前 MUST 逐级校验路径无符号链接/Junction 且真实路径严格位于 `projectRoot` 内。

#### Scenario [S3]: 阻断指向仓外的符号链接或 Windows Junction 适配器写入
- **GIVEN** 仓库内 `.claude` 或 `.agents` 是指向仓库外部受害目录的符号链接或 Windows Junction
- **WHEN** 执行 `specrule init --tools claude --yes` 或 `installToolAdapters()`
- **THEN** 引擎在写入前抛出 `ADAPTER_SYMLINK_ESCAPE` 并以非 0 退出，外部受害目录保持零新增与零修改；合法仓内目录及指向仓内规范目录的 `--symlink` 技能软链正常安装。

### Requirement: Linear SQL Risk Classification Without PURITY_ESCAPE Downgrade
`computeReviewPlan()` MUST 识别 SQL DML/DDL 与原始查询执行 API 及 SQL 拼接/插值，阻止含 SQL 逻辑的支付/账单文件被 `PURITY_ESCAPE` 降级为 `standard`。

#### Scenario [S4]: 支付域 SQL 拼接升级为 `strict` 且纯内存数学保持 `standard`
- **GIVEN** 变更包含 `src/payments/checkout.ts`（含 ``SELECT * FROM accounts WHERE id=${sqlQuery}``）或纯内存四则运算文件 `src/payments/calc.ts`
- **WHEN** 调用 `computeReviewPlan()`
- **THEN** 含 SQL 拼接/DML 的 `checkout.ts` 判定为 `strict`（绝不降级），且纯内存数学 `calc.ts` 仍保持 `standard` 无误报。

### Requirement: Sanitized Config Normalization & Prototype Pollution Defense
`loadConfig()` / `createDefaultConfig()` MUST 过滤所有非法数值（如负数/NaN `staleDays`、`idleTimeoutMs`、`maxTimeoutMs`）并递归剥离 `__proto__`/`constructor`/`prototype` 键。

#### Scenario [S5]: 负值 `staleDays` 与 YAML 原型污染键不泄漏到配置对象
- **GIVEN** `specrule/config.yaml` 包含 `workflow.staleDays: -5`、`verification.idleTimeoutMs: -100`、`maxTimeoutMs: NaN` 及 `__proto__` 块
- **WHEN** 调用 `loadConfig()`
- **THEN** `config.workflow.staleDays` 为 `undefined`（绝不为 `-5`），超时回退安全默认值，且 `Object.prototype` 及返回对象无污染属性。

### Requirement: Zero-Follow Workspace & Production Fingerprinting
`computeWorkspaceFingerprint()`、`computeArtifactsFingerprint()` 与 `computeProductionTokenFingerprint()` MUST 全链路使用 `lstatSync` 禁止跟随指向仓外或循环的符号链接/Junction。

#### Scenario [S6]: 修改仓外符号链接/Junction 目标不改变工作区与生产指纹
- **GIVEN** 仓库内存在指向仓外目录的 `src/ext-link` Junction/符号链接（以及自引用循环软链）
- **WHEN** 两次调用 `computeWorkspaceFingerprint()` 与 `computeProductionTokenFingerprint()` 并在其间修改仓外文件内容
- **THEN** 不抛异常、不陷入死循环，且前后指纹完全一致（外部编辑零影响）。

### Invariant: 全链路命令信任、TDD RED 不可逆守恒、适配器路径围栏与零跟随指纹不得在任何 CLI 入口或跨平台文件系统上退化绕过
