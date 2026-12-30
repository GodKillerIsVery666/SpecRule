# Proposal: v0.14.0 Round 2 HOLD Closure — Probes Narrowing, Fenced Placeholder & Gradle Plural Guard

## Why
第二轮四模型复审中 Neon（及 Opus 5.6 独立交叉定位）暴露 3 处真实阻断项：1）`risk-rules.ts:38` 过宽的 `/(?:^|\/)\.probes\//i` 允许把恶意生产代码藏入 `src/.probes/helper.ts` 绕过 6 层门禁；2）`lifecycle.ts:572,599` 的 `hasPlaceholderSpec` 未屏蔽 fenced code block 且压过已验证/已录 RED 阶段；3）`jvm-cmd-inspect.ts` 漏同步 Gradle 复数 `*Tests` 导致 `-q`/`-m`/`-x` 守卫绕过。另顺手收口 3 条低危一致性项。

## What Changes
- **Capability `spec-engine`**: 收窄 `.probes/` 非生产过滤仅匹配 SpecRule 探针保留命名；对 `hasPlaceholderSpec` 屏蔽代码块并加 `evidenceStatus === 'missing' && !hasRedReceipt` 守卫；对齐 `jvm-cmd-inspect.ts` Gradle `Tests?` 复数任务识别；同步 `syncChangeSpecs` `baseSha`/`baseTree`、`doctor-spec-index` 历史外语别名净化与上限对齐、以及 `module-mismatch` 路径 `realpath` 归一。
- **Target files**: `src/core/review-planner/risk-rules.ts`, `src/core/change-manager/lifecycle.ts`, `src/core/probe-runner/jvm-cmd-inspect.ts`, `src/core/change-manager/archive-sync.ts`, `src/commands/doctor-spec-index.ts`, `src/core/probe-runner/module-mismatch.ts`, `tests/v0140-rt-round2-hold-closure.test.ts`。
