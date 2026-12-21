# 增量规格：spec-engine（v0.7.1 跨模型实测 4 项引擎短板修复）

## ADDED Requirements

### Requirement: Ordinary-Path Structured SQL DML & Auth Declaration Risk Escalation
`computeReviewPlan` MUST 在普通生产路径上识别去注释后的结构化 SQL DML 与鉴权/权限控制函数声明，在 `quick` 模式下触发 `exit 4` 升级，同时避免对纯 UI 辅助函数、注释 SQL 及普通英文文案误报。

#### Scenario: [S1] 普通路径鉴权声明+SQL/租户组合升 STRICT，独立 SQL DML 或鉴权声明升 STANDARD 并触发 quick exit 4
- **WHEN** `quick` 变更修改普通生产文件 `src/orders.mjs` 新增 `export function authorizeOrderAccess(user, tenantId)` 与参数化多行 `SELECT id, tenant_id FROM orders WHERE tenant_id = $1`，或仅新增参数化 SQL DML / 独立 `checkPermission(user, role)` 声明
- **THEN** 鉴权声明+SQL/租户组合定级 `strict`（原因含 `AUTH_SQL_OR_TENANT`），独立参数化 SQL DML 或带安全语境的鉴权声明定级 `standard`（原因含 `SQL_DML` 或 `AUTH_DECLARATION`），在 `quick` 模式下执行 `finish` / `verify --close` 必返回 `exit 4` 并自动升级为 `full`。

#### Scenario: [S2:edge] 纯 UI 名称、注释 SQL 与普通英文文案不误升档
- **WHEN** 生产文件仅新增纯 UI 辅助函数 `export function authorizeBanner() { return '<div>Click</div>'; }`、注释 `// SELECT id FROM orders WHERE id = 1` 或英文提示 `"Please select an option from the dropdown"`
- **THEN** `computeReviewPlan` 保持 `riskFloor: 'light'` 且不触发 `quick` 升级。

### Requirement: Monorepo Hoisted Vitest Specialization Containment
`parseTrustedBaseRedSpecialization` MUST 在 Git Monorepo 子包中向上至 `gitCtx.repoRoot` 查找提升的 `node_modules/vitest/vitest.mjs`，并校验包身份与 `canonicalRepoRoot` 严格包含，持续阻断仓外软链与同前缀兄弟目录逃逸。

#### Scenario: [S3] Monorepo 子包向上命中仓库根提升的 Vitest 并返回 shell-free 执行元组
- **WHEN** Git 仓根存在 `<repoRoot>/node_modules/vitest/vitest.mjs`（及其 `package.json` `name === "vitest"`），子包 `packages/billing` 已信任 `npx vitest run` 并执行 `npx vitest run tests/invoice.test.ts`
- **THEN** `parseTrustedBaseRedSpecialization` 向上解析到仓库根 `vitest.mjs` 并返回 `{ exe: process.execPath, args: [vitestReal, 'run', 'tests/invoice.test.ts'] }`。

#### Scenario: [S4:security] 仓外软链、同前缀兄弟目录（/repo-evil）、伪造 package.json 与非 Git 父目录一律拒绝
- **WHEN** `vitest.mjs` 软链指向仓外或同前缀兄弟目录 `/repo-evil`，或其相邻 `package.json` 的 `name` 不为 `"vitest"`，或在非 Git 目录中仅父目录存在 `node_modules/vitest`
- **THEN** `parseTrustedBaseRedSpecialization` 返回 `null`（绝不放行未受信任执行）。

### Requirement: Git-Bounded Subdirectory SpecRule Root Discovery
非 `init`/`uninstall`/`tools` 命令在未显式传入 `options.cwd` 时 MUST 在当前 Git 仓库边界内自动向上定位最近的非软链 `specrule/config.yaml`，并仅向 `stderr` 输出一次根目录提示以保持 `--json` `stdout` 纯净。

#### Scenario: [S5] Git 仓内子目录与 Monorepo 子包内嵌目录自动定位最近根且不污染 JSON 输出
- **WHEN** 在已初始化仓库的 `specrule/changes/<id>/` 或 Monorepo 子包 `packages/billing/src/` 子目录运行 `specrule status --json` 或 `specrule validate`
- **THEN** 命令自动定位到最近的 `specrule/config.yaml` 所在目录并成功执行，`stdout` 保持合法纯 JSON，向上解析提示仅输出至 `stderr`。

#### Scenario: [S6:security] 非 Git 目录、Monorepo 未初始化兄弟包、软链 specrule 及 init 命令绝不上溯
- **WHEN** 在非 Git 目录（即使父目录存在 `specrule/config.yaml`）、Monorepo 兄弟包 `packages/other/`（上层至 `.git` 根均无 `specrule/config.yaml`）、软链 `specrule/config.yaml`，或执行 `specrule init` / 显式传入 `options.cwd` 时
- **THEN** 绝不越界向上解析，`packages/other/` 仍报告未初始化，`init` 严格在当前目录执行。

### Requirement: Rust Negative Assertion Coverage in Diff-to-Test Audit
`computeDiffToTestAudit` MUST 精准统计 Rust `#[should_panic(expected = "...")]`（含带空格与字符串内含 `)` 变体）、`assert!(...is_err())`、`.unwrap_err()`、`.expect_err()` 与 `matches!(..., Err(...))`，同时不误计 `assert!(r.is_ok())`、裸 `if r.is_err()` 及非 Rust 文件中的同名调用。

#### Scenario: [S7:edge] Rust 负向断言全覆盖且排除正向断言与非断言控制流
- **WHEN** `computeDiffToTestAudit` 审计新增 `#[should_panic(expected = "bad ) paren")]`、`#[should_panic ]`、`assert!(res.is_err())`、`res.unwrap_err()`、`res.expect_err("msg")`、`assert!(matches!(res, Err("E")))`、`assert!(res.is_ok())`、`if res.is_err() { return; }` 的 `.rs` 测试文件，以及含 `matches!(x, Err(1))` 的非 `.rs` 文件
- **THEN** `.rs` 测试文件精确计 6 条负向断言，`assert!(res.is_ok())`、裸 `if res.is_err()` 与非 `.rs` 文件中的 Rust 语法均不被误计。

### Invariant: 普通路径风险升档、Monorepo 提升依赖解析与子目录向上定位绝不得突破 Git 仓库边界或软链 containment，且不得对纯 UI 代码、英文文案、`--json` 输出或既有 `quick`/全量单测产生误伤回归。
