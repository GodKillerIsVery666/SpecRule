# 变更提案：将 SpecRule 自身仓库完整对齐至 v0.5.3 SDD × TDD 规范

## 目标
将本仓库自身配置、工具适配器（Claude Code / Codex / Antigravity / Universal）与 `specrule/specs/spec-engine/spec.md` 活规范同步至 `v0.5.3`，并生成 `specrule/spec-index.json` 活规范雷达与契约测试基线。

## 非目标
- 不修改现有核心引擎业务逻辑，不引入新命令或破坏既有 64 条单测。

## 验收标准
- `specrule doctor` 全部 4 个工具适配器与通用技能 10/10 校验通过（SHA-256 一致）；
- `specrule/config.yaml` 迁移至 `zh-CN`、`idleTimeoutMs: 300000`、`maxTimeoutMs: 0`；
- 本变更经 `specrule finish` 归档后，生成 `specrule/spec-index.json` 且 `specrule validate --all`、`npm test` 全绿。
