# Proposal: v091-ci-and-csharp-probe

- **目标**：落地 `v64` 圆桌共识的 `v0.9.1` 稳态收口：根治 CI `macos-latest` 队列假红叉、补齐 `go` 3-OS 真构建 CI、接通 C# 单测试 `.csproj` 零配置 `native` 自动盲探针、补齐 `v0.7/v0.8 → v0.9` 升级迁移兼容自检，并发布防注水 GUI IDE 真机验证协议与 `Trae CN` 诚实摸底记录。
- **范围**：`.github/workflows/ci.yml`、`src/core/probe-runner/`、`src/core/red-receipt/language-drivers.ts`、`tests/`、`docs/verification/`、`README*.md`、`CHANGELOG.md`、版本清单。
- **非目标**：Maven/Gradle 离线真构建 CI、Java/Kotlin 单模块 `native` 与 Windows `.cmd/.bat` 安全启动器延至 `v0.10.0`；C/C++ 诚实保持 `manual-cmd`（绝不修改 `CMakeLists.txt`）；未获真实 GUI 加载证据前不将 `trae`/`cursor`/`windsurf` 升为 `verified`。
- **增量依据**：增量扩展 `specrule/specs/spec-engine/spec.md` 与 `specrule/specs/tool-adapters/spec.md`，保持全部既有契约零回归。
