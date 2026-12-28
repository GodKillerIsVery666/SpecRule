# 变更提案：波次四纵深安全加固（风险分级、无损拆分、只读Store防篡改、全局护栏与L1钩子）

- **变更 ID**: `v0131-w4-security-split-stores-hardening` | **模式**: `full`
- **范围（Delta）**：在既有 `spec-governance` / `spec-engine` / `tdd-verification` 契约之上，闭环修复 Wave 4 Track 4A 实证的 6 类高危/中危真缺陷：`spec-guardrails-migration.ts` 全局 `require` 迁移误报、`review-planner` 漏调 `STRICT_NATIVE_CONTENT_REGEX` / `SOFT_STRICT_CONTENT_REGEX` 漏 I/O 与 DB / `SQL_INTERPOLATION_REGEX` 漏 Rust `format!` 与 C# `$""`、`spec-guardrails-parser.ts` 大小写不敏感 FS 作用域旁路与滑窗重叠、`spec-split` 静默丢失 `## Invariants` bullet / `specrule-contracts` / preamble 代码块 `# ` 注释及空白正则破坏、`stores.ts`+`fingerprint.ts`+`spec-guardrails.ts` 只读 Store 软链/Junction 逃逸与缓存内容 SHA 篡改检测，以及 `git-guard.ts` 子目录 `.probes/` 拦截与 `markdown-fence.ts` 列表缩进护栏保活。
- **不做**：不改 `quick` 仅基于 `sizeFloor` 的既有分级策略；保持全量 100+ 套件、0 软告警与 0 循环依赖。
