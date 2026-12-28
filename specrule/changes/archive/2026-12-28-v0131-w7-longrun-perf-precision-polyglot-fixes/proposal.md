# 变更提案：v0131-w7-longrun-perf-precision-polyglot-fixes

## 背景与目标（增量）
聚焦波次七超长程演进（轨道 7A）与千文件大仓压测（轨道 7B）暴露的 6 项高频真实工程缺陷，只修实测撞痛用户的核心问题：
1. 修复 JS/TS 正则字面量内反引号/引号吞没文件后半段 `expect(` 断言计数；
2. 修复多语言仓中异构编译型 `verification.probeCommand`（如 `cargo test`）劫持 JS/TS 与 Python 原生盲探针并触发 `--trust` 非交互死锁；
3. 将 `checkForbidGuardrails` 的 `O(N)` 逐个 `git show` 改为单次 `git cat-file --batch` 批量读取（大仓提速 20× 以上）；
4. 修复 `hooks/session-start.mjs` 在 >4 活规范大仓中忽略当前活跃变更能力域的失明缺陷；
5. 修复 `spec-index` 共享目录 `dirPrefixes` 对已有精确归属文件产生跨域噪音刷屏；
6. 在 `workspace-diff` 统计差异行数时增加 `--ignore-cr-at-eol`，消除 Windows CRLF↔LF 换行震荡误升 `STRICT`。

## 影响范围
- `src/core/red-receipt/assertion-scan.ts`、`src/core/probe-runner/runner-detect.ts`、`src/core/probe-runner/mount-helpers.ts`
- `src/core/spec-guardrails.ts`、`hooks/session-start.mjs`
- `src/core/spec-index/context-and-integrity.ts`、`src/core/spec-index/matcher.ts`、`src/core/review-planner/workspace-diff.ts`
- 回归测试：`tests/v0131-w7-longrun-perf-precision-polyglot.test.ts`
