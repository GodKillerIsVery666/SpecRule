# Proposal: v0.14.0 Roundtable Wave 2 — Probe Runner, Module Mismatch & Cargo Workspace Hardening

## Why
四模型深水复盘确认了 4 组探针与工作区解析缺陷：`cargo-workspace-advisor.ts` 与 `cargo-workspace.ts` 重复维护 TOML 解析且 `matchCargoExcludePattern` 漏掉 `**`/`?`；`module-mismatch.ts` 存在 4 处边界漏洞（POSIX 绝对 `.csproj`、`-tl` 吞参、Gradle `*Tests`、Maven `nonModuleLeaf`）；`rust-probe.ts` 在无系统 `cargo` 时裸退回 `'cargo'`、同 crate 含 `--lib`/`--doc`/`--test <other>`/`--exclude` 时误选配置命令，且 Cargo 探针校验易受 stdout/stderr 乱序与 128KB 截断影响；`specializeRustRed` 的附加参数未对称支持 `-p<pkg>`/`-p=<pkg>`。

## What Changes
- **Capability `probe-runners`**: 统一 Cargo 工作区解析并支持 `**`/`?` 排除模式；修复 `module-mismatch.ts` 4 处跨栈匹配漏洞；收紧 `rust-probe.ts`/`runner-detect.ts` 系统 `cargo` fail-closed、不兼容目标参数回退原生探针及流分离校验；在 `driver-specializers.ts` 补齐 `-p<pkg>`/`-p=<pkg>` 对称校验。
- **Target files**: `src/core/red-receipt/cargo-workspace.ts`, `src/core/probe-runner/cargo-workspace-advisor.ts`, `src/core/probe-runner/module-mismatch.ts`, `src/core/probe-runner/rust-probe.ts`, `src/core/probe-runner/runner-detect.ts`, `src/core/probe-runner/orchestrator.ts`, `src/core/red-receipt/driver-specializers.ts`, `tests/v0140-rt-probe-and-workspace-hardening.test.ts`。
