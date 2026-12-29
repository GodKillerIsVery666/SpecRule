# Proposal: 企业多模块交互式探针配置向导

## Why
多模块 Maven、Gradle、多项目 C# `.sln`/Unity、CMake 与 Cargo 虚拟工作区在 `specrule doctor` 和 `PROBE_RUNNER_REQUIRED` 中仅输出只读 YAML 片段，首次接入仍需手工粘贴 `probeTargetDir`/`probeCommand` 并逐条配置信任。

## What Changes
- 在既有 `specrule doctor` 下新增 `--setup-probe` 与 `--module <label>`（严格维持 26 个顶层子命令不膨胀），由独立模块 `src/commands/doctor-probe-setup.ts` 与 `src/commands/doctor-probe-setup-yaml.ts` 实现。
- 使用 `YAML.parseDocument` AST 更新 + 原子写入无损保留 `specrule/config.yaml` 既有注释与配置；非交互/`--module` 绝不静默授信，交互 TTY 默认取消且授信需显式 `[y/N]` 并增量合并已有信任集。
- `specrule init` 交互式 TTY 在检测到多模块且未配置探针时复用同一向导（`--yes`/非 TTY 绝不自动猜选），并保留既有 `verification` 自定义字段。
