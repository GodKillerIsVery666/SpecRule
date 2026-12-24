# Proposal: v0122-cross-battle-fixes

## Why & Delta Scope
基于 v0.12.1 12 场跨模型（ds/mimo/minimax/sense）交叉实战暴露的 5 项实锤缺陷与圆桌 v95 共识，在现有 `spec-governance` / `spec-engine` / `tool-adapters` / `worktree-git` 活规范之上进行精准补丁修复（v0.12.2）：
1. 修复 `sync --split` 后未 commit 时 `FORBID_RULE_TAMPER` 跨文件误报，同时封死空壳/代码块/缩窄作用域/symlink 绕过并补齐 `git ls-tree -c core.quotepath=false`。
2. 修复 `workflow.riskGlobs` 非数组对象静默降级为 `light` 的安全漏洞：兼容单键 `{ strict: string[] }`（带弃用告警），其余非法结构全链路 fail-closed（`INVALID_CONFIG`）。
3. 将 `handoff`、`git-guard`、`tools` 接入 `resolveCommandProjectRoot()` 并加全量命令静态守卫；收窄升级 `git-guard` 拦截仓根 `.probes/` 目录；修复 `doctor SPEC_BLOAT`、`update --dry-run`、`protocol`/`SKILL` 速查与 `sync --split --plan -` DX 盲区。
