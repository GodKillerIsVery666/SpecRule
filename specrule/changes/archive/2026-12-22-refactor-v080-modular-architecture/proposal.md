# Proposal: refactor-v080-modular-architecture

## Why
`v0.7.x` 连续加固使核心逻辑堆叠在 5 个巨型单文件中（`red-receipt.ts` 4,272 行、`change-manager.ts` 2,832 行、`probe-runner.ts` 2,278 行、`worktree-manager.ts` 2,126 行、`traceability.ts` 1,997 行，合计 13,505 行），已逼近维护临界点。按 `roundtable-v51` 共识，在推进 `v0.8.0` 任何新语义改动前，先以“纯重构、零行为漂移”原则完成模块化拆解、表驱动 `LanguageDriver` 抽象与 CI 单文件行数硬守卫。

## What Changes
- 保留 5 个原核心模块为薄 Facade 兼容导出（`src/core/{red-receipt,probe-runner,worktree-manager,change-manager,traceability}.ts`），按单一职责拆入同名子目录，拆分后全部子模块与薄 Facade 严格 `<=800` 行。
- 新增表驱动 8 语言 `src/core/red-receipt/language-drivers.ts`（统一扩展名、注释风格、测试提示与受信任 RED 命令特化契约），保持纯 TypeScript 零原生/WASM 依赖。
- 新增 `scripts/check-file-size.mjs` 并接入 `package.json`（`lint:size`）与 `.github/workflows/ci.yml`：所有新建/重构模块硬上限 `<=800` 行，其余存量文件设只降不升棘轮上限，防止巨型单文件回潮。
