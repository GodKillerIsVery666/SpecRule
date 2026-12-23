# 增量规格：spec-engine

## ADDED Requirements

### Requirement: 全仓 `src/` 100% `<= 800` 行零历史棘轮清零与薄门面完全向后兼容
- `scripts/check-file-size.mjs` 中 `LEGACY_RATCHET_CEILINGS` 不得包含任何 `src/` 路径（仅保留独立单文件副本 `hooks/pre-tool-guard.mjs`），且 `src/` 下所有 `.ts` 文件行数均严格 `<= 800` 行。
- 原 6 个历史大文件（`src/core/review-planner.ts`、`src/core/spec-index.ts`、`src/adapters/installer.ts`、`src/commands/verify.ts`、`src/core/validator.ts`、`src/commands/finish.ts`）必须拆分为单一职责内聚子模块，并在原路径保留 `<= 80` 行的薄门面全量 re-export 原有全部公共函数、常量与类型，确保零破坏性变更与零循环依赖。
- 发版元数据按 `0.10.x` 小版本策略同步至 `0.10.2`（`package.json`、`.claude-plugin/plugin.json`、`.claude-plugin/marketplace.json`、`CHANGELOG.md`、`ARCHITECTURE.md`）。

#### Scenario: [S1] 清零全部 6 条 `src/` 历史棘轮且全仓 `src/` 100% `<= 800` 行
- GIVEN `scripts/check-file-size.mjs` 与整个 `src/` 目录
- WHEN 核查 `LEGACY_RATCHET_CEILINGS` 键集合并执行 `checkFileSizes(repoRoot)`
- THEN `LEGACY_RATCHET_CEILINGS` 中零 `src/` 条目、仅保留 `hooks/pre-tool-guard.mjs`，`checkFileSizes` 通过且全部 `src/**/*.ts` 行数 `<= 800`、6 个原门面文件均 `<= 80` 行

#### Scenario: [S2] 6 个原模块门面全量运行时导出与既有语义 100% 向后兼容
- GIVEN 拆分后的 6 个原路径门面（`review-planner.js`、`spec-index.js`、`installer.js`、`verify.js`、`validator.js`、`finish.js`）
- WHEN 动态导入并逐一校验原有公共函数与常量导出
- THEN 全部既有导出均存在且类型正确、无循环导入初始化异常，全量 64 套既有测试零行为回归

#### Scenario: [S3] `v0.10.2` 版本锁与架构文档同步一致
- GIVEN `package.json`、`.claude-plugin/*.json`、`CHANGELOG.md`、`ARCHITECTURE.md`
- WHEN 核验版本号与模块化结构描述
- THEN 版本一致为 `0.10.2`，`CHANGELOG.md` 记录 `## [0.10.2]`，`ARCHITECTURE.md` 准确反映 `src/` 零 legacy 棘轮全模块化布局
