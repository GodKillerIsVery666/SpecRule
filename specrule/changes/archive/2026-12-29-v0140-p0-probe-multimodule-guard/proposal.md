# 变更提案：修复多模块探针假绿与Rust导出识别

- **变更 ID**: `v0140-p0-probe-multimodule-guard` | **模式**: `full`

## 目标与范围（Why & Scope）
- **In Scope**:
  1. `F-004` 多模块/多 crate 工作区探针门禁假绿纵深修复：
     - `src/core/probe-runner/rust-probe.ts`：非显式 `--cmd`（`runnerKind !== 'custom'`）且能确定原生目标时，优先使用原生 `shell: false` 精准命令，不被单模块 `config.yaml` 的 `probeCommand` 压过；兼容异构栈 `probeCommand`；增加 `verifyCargoProbeExecution(output, expectedStems)` 校验 Cargo 真实执行了挂载探针且通过 `>= 1` 条测试。
     - `src/core/probe-runner/types.ts` & `orchestrator.ts`：新增 `rustExpectedStems?: string[]` 并在 `exitCode === 0` 时执行真实性校验，未命中或 0 测试强制 `exitCode = 5` + `PROBE_INVALID`。
     - `src/core/probe-runner/runner-detect.ts`（或辅助函数）：跨编译生态（Maven `-pl`/`--projects`、Gradle `:<mod>:test`、C# `dotnet test <Proj.csproj>`）下，探针显式声明 `// specrule-probe-dir` 且走 `configured` 命令时校验模块错配并 fail-closed 抛 `PROBE_INVALID`。
  2. `F-002` `src/core/traceability/diff-audit.ts`：`extractExportedSymbols` 补充识别 Rust `pub` 导出符号（排除 `pub(crate)`/`pub(super)`/`pub(in ...)` 及注释/字符串伪匹配）。
- **Out of Scope**:
  - `qimen-studio` 仓修改、git commit/push、`specrule finish` 归档（留待盲审后）。

## 设计与关键决策（Design）
- 保留 `v061` 等既有显式 `--cmd`（`runnerKind === 'custom'`）挂载验证行为；为原生及运行 `cargo test` 的自定义/配置命令填充 `rustExpectedStems`，在 `orchestrator.ts` 统一用 `verifyCargoProbeExecution` 分段解析 Cargo 输出防止 `smoke.rs` 掩护 0-test 探针。
- 模块错配校验仅在探针显式声明 `// specrule-probe-dir` 且使用 `configured` `probeCommand` 限定子模块时触发，根级未限定命令不误报。
- 严格遵守 `lint:size`（所有文件 `< 700` 行）与 `lint:cycles`（0 环）。
