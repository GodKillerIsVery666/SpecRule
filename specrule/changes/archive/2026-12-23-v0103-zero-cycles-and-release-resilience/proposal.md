# 变更提案：v0.10.3 全仓零循环依赖常驻架构守卫与 Release 防争抢加固

- **目标**：清零 `src/` 剩余 9 条历史运行时循环依赖实现全仓 0 环；新增零依赖常驻 `scripts/check-cycles.mjs`（`npm run lint:cycles`，含大小写敏感导入检查）、12 个门面 `dist/` 运行时导出快照、`hooks/pre-tool-guard.mjs` 行为防漂移守卫、`check-file-size.mjs` 700 行软预警，并加固 `release.yml`（`workflow_dispatch` 按 tag 补发、`concurrency` 与 `wait-for-ci` 消除双 `macos-latest` 15 分钟排队争抢）。
- **增量边界**：沿用 `specrule/specs/spec-engine/spec.md` 既有不变量；解环严格零行为变更，不删减 3-OS Release 门禁、不引入第三方原生/WASM 依赖。
- **验证**：新增 `tests/v0103-architecture-guards.test.ts`（`[S1]`–`[S4]`）强 RED 守恒 + 独立盲测探针 + 圆桌 `v72` 一致 `GO` + 全量 `specrule finish`。
