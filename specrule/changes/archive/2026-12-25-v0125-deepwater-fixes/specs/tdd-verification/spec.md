# Delta Specification: tdd-verification

## ADDED Requirements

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

### Invariant: 任何防误报豁免（`helper-strip.ts`、`NON_PRODUCTION_PATTERNS`、CLI 摘要折叠）MUST NOT 削弱 RED 守恒防篡改语义、`--refresh-review` 敏感文件保护、Husky L1 真实拦截校验或非双 TTY fail-closed 信任门禁。
