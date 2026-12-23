# 提案：v0100-jvm-part-b

- **目标**：收口 `v0.10.0` —— 补齐单模块 Gradle Java/Kotlin `native` 自动盲探针（含防 1s `mtime` 粒度与旧报告伪造的新鲜 `TEST-<exactFqn>.xml` 磁盘校验，升级 `kotlin.autoProbe = 'native'`）、新增零伪造人工 60 秒 GUI IDE Level-2 沙盒脚本（`scripts/prepare-ide-level2-sandbox.mjs`），并同步 `0.10.0` 发版元数据与 8 语言完整文档矩阵。
- **范围**：复用 Part A `jvm-launcher.ts` 与 `jvm-lexer.ts` 新增 `src/core/probe-runner/gradle-probe.ts`（`<=800` 行）；接入 `runner-detect.ts` / `orchestrator.ts` / `probe-hint.ts` / `language-drivers.ts`；扩充 `tests/v0100-jvm-live.test.ts` 增加 Gradle 零配置盲探针 3-OS 实时闭环；保持 `trae`/`cursor`/`windsurf` 诚实为 `community`。
- **风险与约束**：严格遵守已有 `spec-engine` / `tool-adapters` 活规范不变量（全链路 `shell: false`、绝不跑 `./gradlew`、绝不伪造 GUI 证据、绝不承诺 `1.0`、模块化文件 `<=800` 行）。
