# Proposal: fix-v074-cross-model-hardening

## Why
v0.7.4 12 臂跨模型实战定位出 5 项引擎与护栏短板：Python 盲探针绕过 `tests/` 导入禁令与跨行 `import ... from` 穿透、`--promote` 生成不可发现的 `probe-*.py` 死测试文件、Python 关键字参数与局部循环变量触发 `RED_RECEIPT_INVALID` 误报、审前 `--allow-no-red` 导致审后 `--refresh-review` 结构性死锁，以及 `pre-tool-guard.mjs` 遗漏 `specrule/.stores/` 只读与 Shell 重定向写入拦截。

## What Changes
- `src/core/probe-runner.ts`：词法去注释多语言 `tests/` 导入阻断、修复 `probeReferencesProdCode()` 跨行正则穿透，以及多语言规范化 `--promote` 命名（Python `test_probe_*.py`、Rust `probe_*.rs`、Go `*_test.go`、JS/TS 向后兼容）。
- `src/core/red-receipt.ts`：Python `def` 测试块按括号深度跳过关键字参数，并仅在块内显式声明 `global`/`nonlocal` 指向受保护外层符号时触发外层裸赋值拦截。
- `src/core/change-manager.ts`：`ReviewedWorkspaceSnapshot` v2 记录审前 `allowNoRedReasonAtReview` 与 skip/only/xfail 基线，解死锁同时严守审前未豁免与零弱化红线。
- `hooks/pre-tool-guard.mjs`、`src/adapters/installer.ts`、`hooks.json`：新增 `specrule/.stores/` 与 `stores.lock` 只读拦截、分段引号感知 Shell 写入汇聚拦截及 `PreToolUse` matcher 同步升级。
