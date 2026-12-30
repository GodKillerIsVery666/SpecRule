# 提案：P6 第二轮圆桌安全与精度收口（Wave 3）

- **背景**：第二轮四模型独立复验由 `@helium-p6` 与 `@neon-p6` 暴露 4 项实锤安全/精度缺陷（1 HIGH + 2 HIGH/MEDIUM + 1 MEDIUM）及 2 项边界问题，必须彻底闭环。
- **范围**：`src/core/probe-runner/rust-probe.ts`、`src/core/probe-runner/static-audit.ts`、`src/core/traceability/http-neg-assert.ts`、`src/core/traceability/scenario-scan.ts`、`src/core/delta-merger.ts`、`src/commands/doctor-spec-index.ts`。
- **边界**：严格保持既有全部活规范与 119 套件零回归，全仓模块化文件 `<= 700` 行且 0 环依赖。
