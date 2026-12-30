# Proposal: 修复 STRICT 探针 specHash 变更死锁与跨模块边界加固

## Why
奇门小筑 `p2-04` 实战暴露 `F-006` 死锁：变更在 `specrule probe` 通过（`exitCode: 0`, `attempts: 2`）后修订 `spec.md` 触发 `specHash mismatch`，`specrule finish` 要求重跑 `specrule probe`，但 `orchestrator.ts` 仅按 `codeFingerprint` 拦截 `MAX_PROBE_ATTEMPTS`，造成死锁。同时补齐盲探针静态复核发现的 3 处跨模块/stderr/异构栈边界微瑕。

## What Changes
- `src/core/probe-runner/orchestrator.ts`：仅在上一回执为 `exitCode === 0` 且 `specHash` 变更时重置当前 `(codeFingerprint, specHash)` 尝试计数；失败回执（`exitCode !== 0`）仍严格绑定 `codeFingerprint` 禁止借改 `spec.md` 绕过 2 次上限。
- `src/core/probe-runner/rust-probe.ts`：当显式提供 `stderrOutput`（含空串）时强制要求 `stderr` 命中 `Running tests/<stem>.rs (`，封堵空 stderr + stdout 伪造。
- `src/core/probe-runner/module-mismatch.ts` & `mount-helpers.ts`：补齐 `-pl !:mod` 嵌套排除、`-f parent/pom.xml -pl :mod` 作用域匹配及 Rust 异构过滤（`node`/`deno`/`tsx`/`ts-node`/`ruby`/`php`）。
