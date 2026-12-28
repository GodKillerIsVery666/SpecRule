# probe-runners 增量规范（Delta Spec）

> 增量引用模式：仅记录相对 `specrule/specs/probe-runners/spec.md` 的新增条款与场景。

## Invariants
- Rust 工作区成员解析绝不得跟随软链、越出仓库边界、放行 `exclude` 排除目录或未声明假 crate，也不得被 TOML 注释与多行 `"""`/`'''` 字符串内的伪造 `[package]`/`members` 欺骗；活规范雷达精度收敛绝不得丢失精确路径、别名、目录前缀或合法语义能力域命中。

## ADDED Requirements

### Requirement: Rust Virtual Workspace Glob Resolution for RED and Native Probes
`resolveCargoWorkspacePackageDir`、`synthesizeBareTestFileRedTokens`、`probeReferencesProdCode` 与 `detectProbeRunnerCommand` MUST 共享注释/多行字符串感知且防软链逃逸的 Cargo `[workspace]` 成员解析器（支持单层 `dir/*` 通配、尊重 `exclude` 排除列表并读取真实 `[package] name` 与 `[lib] name`），从而支持目录名与包名不一致的受信任 RED 特化、内联限定 crate 路径识别及工作区成员原生盲探针执行。

#### Scenario [S1]: Resolve glob workspace member package name for trusted RED and bare test file synthesis
- **GIVEN** Rust 虚拟工作区声明 `members = ["crates/*"]`、`exclude = ["crates/bench-*"]` 及多行 `"""[package]..."""` 干扰块，其中 `crates/core/Cargo.toml` 声明 `name = "w1-core"`
- **WHEN** 在已信任 `cargo test` 后执行 `cargo test -p w1-core --test core_tests` 或展开裸文件 `crates/core/tests/core_tests.rs`
- **THEN** 免 `--trust` 成功识别 `crates/core` 对应包 `w1-core`，且 `exclude` 排除的 `w1-bench-skip` 与仓外软链成员一律被拒绝

#### Scenario [S2]: Recognize declared Rust crate qualified paths and natively execute workspace-member probes
- **GIVEN** Rust 工作区盲探针文件顶部声明 `// specrule-probe-dir: crates/core/tests` 并直接调用 `w1_core::auth::check(...)`（未写顶层 `use`）
- **WHEN** 执行静态生产代码审计与 `specrule probe`
- **THEN** 识别 `w1_core` 为已声明工作区 crate（拒绝未声明假 crate `fake_crate::run()`），并原生挂载执行 `cargo test -p w1-core --test <stem>`（`shell: false`）后自动清理临时探针文件

### Requirement: Precision Filtering in Living-Spec Radar Matching
`querySpecContext` MUST 过滤高频通用架构文件名/目录停用词（如 `service`、`controller`、`handler`、`model`、`helper`、`domain`、`module` 等）并防止带共享前缀的兄弟复合能力域（如 `domain-01` vs `domain-07`、`auth-session` vs `auth-oauth`）发生串味误命中。

#### Scenario [S3]: Isolate exact domain capability without 12-way false-positive fan-out on generic filenames
- **GIVEN** 仓库包含 12 个活规范能力域 `domain-01`..`domain-12`（各自关联 `src/domain-XX/service.mjs`）以及 `auth-session` 与 `auth-oauth`
- **WHEN** 查询 `src/domain-07/service.mjs` 或 `src/auth-oauth/handler.ts`
- **THEN** 分别仅命中 `domain-07` 与 `auth-oauth`（绝不因 `domain`/`service`/`auth`/`handler` 泛词误拉入其他兄弟能力域），而精确能力匹配（如 `packages/billing/calc.ts` → `billing`、`src/auth/login.ts` → `auth-session`）保持完整
