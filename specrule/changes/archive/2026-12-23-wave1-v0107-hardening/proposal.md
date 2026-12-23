# 变更提案：wave1-v0107-hardening

## 目标与范围
合并外部代码级审查实锤缺陷修复与四模型圆桌（`v80`）零膨胀技能升级，形成 `v0.10.7` 稳态加固版本：
1. 修复 `querySpecContext` 80 行截断优先级倒挂（优先保底高危告警），并支持缺省零噪音的 `GLOSSARY.md` 可选提示；
2. 修复 `src/core/lexer.ts` 5 处多语言词法解析裂纹（Python 三引号转义、Rust/Kotlin 嵌套块注释、Go 反引号 vs JS 模板插值、关键字前导正则、C# 11+ 四引号原始串）及 15 行重复死代码；
3. 扩充 `assertion-scan.ts` 内置断言（Mockito / FluentAssertions / `expect.*`）、开放 `verification.extraAssertionPatterns`（带 ReDoS 防护）、升级多行平衡括号链式断言提取，并在 `skeleton-guard.ts` 补齐 `describe`/`context`/`suite` 遮蔽拦截；
4. `store-sync.ts` 增加 `aliases` 每域 32 条上限，并让 `CONTRACT_TEST_SHRINK` 在严格防缩水前提下友好放行参数化重构；
5. 在 `specrule tools` 与中英文 README 明确 L0/L1/L2 软硬约束分级与工程护栏诚实定位，零运行时升级 `specrule-explore`/`propose`/`tdd`/`review` 技能。
