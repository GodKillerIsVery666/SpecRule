# Proposal: v0.14.0 Round 4 Final Closure — Eliminate Stray `.probes/` Production Exemption

## Why
第四轮终审中氦模型（`helium-v140`）与 Fable 5.2 共同指出：只要 `isProductionSourcePath` 对 `specrule/` 之外的任何游离 `.probes/` 目录开豁免口，非 JS 语言（Rust `#[path = "../.probes/__sr_probe_evil.rs"]`、Python `app/.probes/__sr_probe_evil.py` 等）即可借 `PROBE_FILE_REGEX` 命名跳过 `plan-engine`、`specrule-forbid` 与 `.review-brief.md`。最彻底零绕过的架构方案是完全删除 `isStrayReservedProbeArtifactPath`，仅由 `specrule/` 排除规范盲探针目录 `specrule/changes/<id>/.probes/`，其余游离 `.probes/` 交由生产审计、`doctor` 告警、`staticAuditProbeFiles` 诊断与 `git-guard` 拦截。

## What Changes
- **Capability `spec-engine`**: 移除 `src/core/review-planner/risk-rules.ts` 中 `isStrayReservedProbeArtifactPath` 及其对 `probe-runner/types.js` 的引用，仅排除 `specrule/changes/<id>/.probes/`；同步收敛活规范需求定义与回归测试。
- **Target files**: `src/core/review-planner/risk-rules.ts`, `tests/v0140-rt-round4-zero-probes-bypass.test.ts`, `tests/v0140-rt-index-audit-and-hygiene.test.ts`, `tests/v0140-rt-round2-hold-closure.test.ts`, `tests/v0140-rt-round3-probes-closure.test.ts`。
