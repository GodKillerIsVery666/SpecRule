# probe-runners 增量规范（Delta Spec）

> 增量引用模式：仅记录相对 `specrule/specs/probe-runners/spec.md` 的新增/修改条款与场景，禁止全文复制未变规则。

## ADDED Requirements

### Requirement: 多模块探针精准执行校验与跨生态模块错配拦截
系统 MUST 在多模块/多 crate 工作区中防止探针门禁出现跨模块假绿与零测试伪通过：
1. 在 `src/core/probe-runner/rust-probe.ts` 中，当**不是**显式 CLI `--cmd`（`runnerKind !== 'custom'`）且 `stems.length > 0` 并能确定原生目标（`mountedInRootTests` 或 `workspaceMemberConsistent && workspaceMemberPkg`）时，优先使用原生 `shell: false` 精准命令（`cargo test --test <stem>` 或 `cargo test -p <pkg> --test <stem>`），不被 `config.yaml` 中单模块 `verification.probeCommand` 覆盖；当 `config.yaml` 的 `probeCommand` 属于非 Rust 异构栈（如 `mvn`/`gradle`/`dotnet`/`ctest`）且无法定位原生目标时，不得将该异构命令喂给 `.rs` 探针。保留 `runnerKind === 'custom'`（CLI `--cmd`）既有用例兼容行为。
2. `ProbeRunnerPlan` MUST 增加 `rustExpectedStems?: string[]`（只要对原生 Cargo 或执行 `cargo test` 的配置/自定义命令挂载了 `.rs` 临时文件即填充 `stems`）；`orchestrator.ts` 在 `rustExpectedStems?.length > 0` 且 `runResult.exitCode === 0` 时调用 `verifyCargoProbeExecution(output, rustExpectedStems)` 分段解析每个 `Running tests[/\\]<stem>\.rs` 区块紧随其后的 `test result: ok. <N> passed; 0 failed`（`<N> >= 1`），严防同包或跨包其他测试文件（如 `smoke.rs`）的 `1 passed` 掩护 `<stem>.rs` 未执行或 `0 passed`；未命中或 `< 1` 时强制改写 `exitCode = 5` 并附 `PROBE_INVALID`。
3. 在 `src/core/probe-runner/runner-detect.ts`（或独立小函数）中，当探针显式声明 `// specrule-probe-dir: <dir>` 并走 `configured` 的 `probeCommand` 时，校验是否存在明显模块错配：Maven `-pl`/`--projects` 模块路径前缀、Gradle `:<mod>:test`（含多级 `:a:b:test`）子项目路径前缀、C# `dotnet test <path/to/Proj.csproj>` 项目目录前缀；错配时 fail-closed 抛 `PROBE_INVALID`。根级未限定子模块的命令（`mvn test`、`gradle test`、`dotnet test`）不得误报。
4. 在 `src/core/traceability/diff-audit.ts` 的 `extractExportedSymbols` 中补充识别 Rust `pub` 公开导出符号（`pub [async] [unsafe] [const] [extern "..."] fn`、`pub struct`/`enum`/`trait`/`type`/`const`/`static`），严格排除 `pub(crate)`/`pub(super)`/`pub(in ...)` 以及注释/字符串字面量内伪匹配。

#### Scenario [S1]: Cargo 虚拟工作区跨 crate 原生精准优先（覆盖单模块 config.yaml probeCommand）
- **GIVEN** 含多个 crate 的 Cargo 虚拟工作区，其中 `specrule/config.yaml` 配置了 `verification.probeCommand: "cargo test -p mod-a --tests"`，而探针位于 `crates/mod-b/tests`（首行 `// specrule-probe-dir: crates/mod-b/tests`）
- **WHEN** 生成执行计划并运行 `specrule probe <id>`
- **THEN** 自动忽略单模块 `config.yaml` 的 `probeCommand`，优先采用原生 `cargo test -p mod-b --test <stem>` 精准执行挂载探针，并设置 `rustExpectedStems` 校验通过

#### Scenario [S2]: Cargo 探针执行真实性校验拦截假绿与 0-test 探针
- **GIVEN** 运行 `cargo test` 的显式 `--cmd` 指向另一 crate（仅有 `smoke.rs` 通过），或挂载的 `<stem>.rs` 不含测试（`0 passed`）
- **WHEN** `orchestrator.ts` 执行探针并在 `exitCode === 0` 时调用 `verifyCargoProbeExecution`
- **THEN** 即使进程返回 `exitCode === 0` 也被强制改写为 `exitCode = 5` 且输出包含 `PROBE_INVALID`，拒绝签发 `PASS` 回执

#### Scenario [S3]: Maven / Gradle / C# 跨模块 `// specrule-probe-dir` 与 `configured` `probeCommand` 错配拦截
- **GIVEN** 探针显式声明 `// specrule-probe-dir: module-b/...`，而 `config.yaml` 的 `probeCommand` 限定在另一模块（如 `mvn -pl module-a test`、`gradle :module-a:test` 或 `dotnet test ModuleA/ModuleA.csproj`）
- **WHEN** 调用 `detectProbeRunnerCommand` 规划运行器
- **THEN** fail-closed 抛出 `PROBE_INVALID`；若 `probeCommand` 为根级未限定命令（`mvn test`、`gradle test`、`dotnet test`）或路径匹配目标模块则正常放行

#### Scenario [S4]: Rust `pub` 公开导出符号识别纳入 `Exports Coverage`
- **GIVEN** 新增或修改 `.rs` 生产文件，包含 `pub fn`、`pub async fn`、`pub struct`、`pub enum`、`pub trait`、`pub type`、`pub const`、`pub static`，以及 `pub(crate)`、`pub(super)`、`pub(in crate::x)` 与注释/字符串中的伪 `pub` 声明
- **WHEN** 运行 `computeDiffToTestAudit`
- **THEN** 仅提取公开 `pub` 导出符号并统计其在测试中的引用覆盖率，排除受限可见性与注释/字符串伪匹配

### Invariant: 原生精准 Cargo 探针优先策略绝不得破坏显式 `--cmd`（`runnerKind === 'custom'`）既有挂载测试行为，不得将异构栈 `probeCommand` 喂给 `.rs` 探针，不得对未限定子模块的根级 Maven/Gradle/C# 命令误报模块错配，且不得改变 Rust `pub(crate)`/`pub(super)` 私有边界。
