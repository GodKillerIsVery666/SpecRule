# 变更提案：v0.6.0 Worktree 写集并发编排与多仓只读 Stores

## 为什么做
根据第 15 轮双回合架构圆桌共识，在不膨胀命令数（总计 ≤23）、不引入重依赖、严守 `specrule/` 单一目录红线的前提下，克制吸收两大业界精华：
1. **吸收 Superpowers 精华**：新增 1 个聚合命令 `specrule worktree` + `new --touch <glob>` 与 `tasks.md [files:]` 零额外文件写集冲突检测 + 宿主无关 Subagent 并发拆解协议。
2. **吸收 OpenSpec 精华**：零新增顶级命令的只读多仓规范挂载 `stores:`（支持本地路径与浅克隆只读 Git 源、缓存于 `specrule/.stores/<name>/`、`specrule/stores.lock` 锁 SHA、按 `store:<name>/` 命名空间自动 4 点注入外部 `Invariant`）。

## 改动范围
- `spec-engine`：`types.ts`、`errors.ts`、`config.ts`、`fingerprint.ts`、`worktree-manager.ts`、`stores.ts`、`spec-index.ts`、`change-manager.ts`、`commands/worktree.ts`、`commands/new.ts`、`commands/context.ts`。
- `tool-adapters`：`cli.ts`、`commands/update.ts`、`commands/doctor.ts`、`adapters/installer.ts`、`skills/specrule-worktree/SKILL.md`、`skills/specrule-execute/SKILL.md`。
