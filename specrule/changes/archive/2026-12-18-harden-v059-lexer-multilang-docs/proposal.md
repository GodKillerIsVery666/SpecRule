# 变更提案：v0.5.9 词法状态机、多语言闭环与发布文档体系

## 为什么做
直面社区与第 15 轮双回合圆桌指出的三大硬伤：① 裸正则/朴素 `{}` 计数在字符串花括号与 `https://` URL 处会算歪块边界和误截代码；② Python 裸 `assert`、Go `go test` 探针掉进 `node --test`、C/C++/C#/Java 测试路径与声明无法识别会直接导致 `SCENARIO_TRACE_INCOMPLETE` 阻断；③ `CHANGELOG.md` 漏更 7 个版本、Release 无结构化更新说明、README 未诚实公示语言与适配器分级。

## 改动范围
- **规范引擎域（`spec-engine`）**：新增零依赖词法状态机 `src/core/lexer.ts`，升级 `red-receipt.ts` / `traceability.ts` / `review-planner.ts` / `config.ts` / `probe-runner.ts`（覆盖 8 语言与全语言 `@spec Sn` 兜底）。
- **工具适配器与发布域（`tool-adapters`）**：`cli.ts` 5 核心命令分组帮助、更新 `skills/` 消除最小场景锚定、补全 `CHANGELOG.md`（`v0.5.2`–`v0.5.9`）、改造 `.github/workflows/release.yml` 自动截取发布正文、同步中英文 README 诚实分级矩阵。

## 预期收益与兼容性
零外部原生依赖，保持轻量体积与跨平台兼容；既有 91 项单测与所有契约 100% 零回归。
