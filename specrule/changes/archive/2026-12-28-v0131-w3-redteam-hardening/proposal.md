# 变更提案：波次三深水红队加固（TDD守恒、跨进程锁、多语言词法与Quick升格能力推断）

- **变更 ID**: `v0131-w3-redteam-hardening` | **模式**: `full`
- **范围（Delta）**：在既有 `tdd-verification` / `spec-governance` / `probe-runners` 契约之上，闭环修复 Wave 3 Track 3A+3B 实证的全部 8 项引擎真缺陷：`esm-bindings` 无分号跨行导出误杀、`local-scope` 嵌套/括号/三元计算键解构绕过、`conservation` JS/TS 共享容器原地变异与 `delete` 旁路、`csharp-mask` `#if false` 死分支泄漏、`parameterized-counter` Rust 空迭代器假参数化与内联表计数、`rust-neg-assert` `|| true` 永真负向计数绕过、`atomic-fs` 损坏锁 30s 僵死与 TOCTOU 覆盖回滚，以及 `quick` 自动升格推断唯一匹配活规范能力域与 `archive` 避免重复日期前缀。
- **不做**：不放松任何 RED 守恒、契约测试或盲探针安全底线；保持 `lint:size`（0 软告警）与 `lint:cycles`（0 环）。
