# 项目上下文 — SpecRule

> SpecRule 自身全面践行并自举 `specrule/specs/` 活规范库（SDD × TDD 确定性工程约束）。

## 项目概述
SpecRule 是一款面向 AI 编码代理的开源 **SDD（规格驱动开发）× TDD（测试驱动开发）** 确定性工程约束框架，支持 24 款主流 AI 编程工具（Claude Code、Codex、Antigravity、DSH、Pi、Cursor、OpenCode、Devin 等）。

## 技术栈与目录结构
- 运行时：Node.js >= 20，TypeScript（ESM，strict + `noUncheckedIndexedAccess`）
- 测试框架：Vitest 5
- 核心引擎：`src/core/`（规格解析、幂等增量合并、统一 diff、流式防挂死验证、TDD RED 回执守恒、2A 场景追溯、活规范索引、风险分档与盲探针执行器）
- 命令层：`src/commands/`（`init` / `new` / `verify` / `probe` / `review` / `finish` / `archive` / `abandon` / `context` / `doctor` 等）
- 技能与钩子：`skills/specrule-*/SKILL.md`、`hooks/`、`src/adapters/`

## 工程约定与硬约束
- **跨平台优先**：所有 CLI 命令与 Hook 脚本必须在 Windows、macOS、Linux 原生运行，不依赖 Bash 专用语法。
- **非破坏式注入**：严禁覆盖用户在 `AGENTS.md`、`CLAUDE.md`、`GEMINI.md`、`.claude/settings.json` 或 `.gitignore` 中托管区块之外的自定义内容。
- **SDD × TDD 闭环**：新功能与高风险改动走 `full` 模式（唯一递增 `[S1]/[S2]...` 场景 + `### Invariant:` + RED 回执 + `finish`；高风险路径必须经独立盲探针 `specrule probe` 验证），局部小修走 `quick` 模式。

## 标准验证命令
- 测试：`npm test`
- 类型检查：`npm run typecheck`
- 构建：`npm run build`
