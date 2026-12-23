# 提案：v0102-legacy-ratchet-zero

- **目标**：清零 `scripts/check-file-size.mjs` 中全部 6 个历史 `src/` 文件的行数棘轮（`review-planner.ts`、`spec-index.ts`、`installer.ts`、`verify.ts`、`validator.ts`、`finish.ts`），将整个 `src/` 目录推进至 **100% 单文件 `<= 800` 行**，薄门面完全兼容既有导出，零行为变更；按 `0.10.x` 小版本策略合并发版 `v0.10.2`。
- **范围**：分两批纯结构拆分 6 个文件为内聚子模块目录（保留原路径薄门面全量 re-export），移除 `scripts/check-file-size.mjs` 中全部 6 条 `src/` legacy 豁免（仅保留零依赖单文件副本 `hooks/pre-tool-guard.mjs`），同步 `ARCHITECTURE.md`、`CHANGELOG.md`、`package.json`、`.claude-plugin/*.json` 至 `0.10.2`。
- **风险与约束**：严格零行为变更、零公共 API 破坏、零循环依赖初始化异常；必须通过独立盲审、圆桌 `v70` 一致 `GO`、全量 64 套单测与 3-OS 实时 CI。
