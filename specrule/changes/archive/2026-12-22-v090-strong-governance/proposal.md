# 提案：v0.9.0 强韧治理与低摩擦升级

- **变更 ID**: `v090-strong-governance` | **模式**: `full`
- **目标**：消除 `Suite G` 实测暴露的 3 项高频摩擦与治理缺口：补齐 `node --test` / `jest` / `python -m unittest` 及裸测试文件路径的受信任单文件 RED 特化、升级 STRICT 盲探针一次命中契约引导、抽离 `src/core/spec-guardrails.ts` 实现双向作用域活规范护栏（`specrule-forbid ... [in <glob>]` 与 `specrule-require: /regex/ in <glob> | reason`）。
- **范围外**：不引入 C# 自动解析 `.csproj` 盲探针（留 `v0.9.1`），不重改无关遗留大文件。
- **既有活规范**：严格遵循 `specrule/specs/spec-engine/spec.md` 全部不变量与契约测试。
