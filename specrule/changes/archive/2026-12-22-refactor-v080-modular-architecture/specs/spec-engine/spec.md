# Delta Spec: spec-engine

## ADDED Requirements

### Requirement: 核心引擎模块化拆解与薄 Facade 兼容导出
五大核心模块（`red-receipt`、`probe-runner`、`worktree-manager`、`change-manager`、`traceability`）MUST 拆分为单一职责子目录模块，且原 `src/core/<module>.ts` 入口 MUST 作为薄 Facade 完整重导出全部既有公开 API（零破坏既有调用方与契约测试）；同时 MUST 提供纯 TypeScript 表驱动 8 语言 `LanguageDriver` 注册表（覆盖 `js`、`python`、`go`、`rust`、`java`、`csharp`、`cpp`、`kotlin`），严禁引入任何原生二进制或 WASM 运行时依赖。

#### Scenario: [S1] 薄 Facade 公开 API 全量兼容与表驱动 LanguageDriver 注册
- **WHEN** 外部调用方从 `src/core/{red-receipt,probe-runner,worktree-manager,change-manager,traceability}.ts` 导入全部既有公开函数/常量，并查询 `LANGUAGE_DRIVERS` 注册表（按语言 ID 或文件扩展名检索 8 种语言）
- **THEN** 所有既有导出符号 MUST 保持类型与运行时行为完全一致，且 `LANGUAGE_DRIVERS` MUST 返回 8 种受支持语言的完整驱动定义（含扩展名、注释风格、命令特化契约），不依赖任何原生/WASM 模块

### Requirement: CI 单文件行数硬守卫（防巨型文件回潮）
仓库 MUST 提供确定性行数检查脚本 `scripts/check-file-size.mjs` 并接入 CI 工作流（`.github/workflows/ci.yml` 与 `package.json#scripts.lint:size`）：五大拆解后模块及其全部子模块与新增文件 MUST 严格 `<=800` 行；其余未拆存量文件 MUST 受只降不升棘轮上限约束；超限时脚本 MUST 以非零退出码阻断 CI 并输出精准超限文件路径与行数。

#### Scenario: [S2] 单文件行数检查通过与超限阻断
- **WHEN** 在完成拆解的仓库执行 `node scripts/check-file-size.mjs`
- **THEN** MUST 返回退出码 `0`（五大拆解模块及其全部子模块均 `<=800` 行）；当以临时目录或超限测试文件（如 850 行 `.ts` 文件）调用 `checkFileSizes()` 时 MUST 返回失败并列出超限文件路径与实际行数

### Invariant: 纯重构零语义漂移不变量
本轮架构拆解 MUST 保持全部 43 套既有回归与契约测试 100% 零改动通过、构建产物与 CLI 行为零漂移，且严禁在 `package.json#dependencies` 中引入任何原生或 WASM 依赖。
