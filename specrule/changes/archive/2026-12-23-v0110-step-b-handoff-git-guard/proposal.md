# 变更提案：v0110-step-b-handoff-git-guard

## 目标与范围
落实 `v82` 四模型圆桌 Step B 共识，补齐跨会话零污染交接与跨宿主 L1 Git 护栏能力：
1. 新增只读命令 `specrule handoff [change-id]`：默认输出至 stdout（支持 `--json` 与 `--temp` 写入系统临时目录），汇总变更状态、`specHash`/验证新鲜度、活规范不变量与下一步，严禁污染仓库或修改 Git 跟踪文件；
2. 新增跨宿主可选 L1 守卫 `specrule git-guard <install|uninstall|status>`：以托管标记段无损包装 `.git/hooks/pre-commit`（拦截 `.probes/`、冲突目录与只读 `.stores/` 提交），遇 Husky 或自定义 `core.hooksPath` 及非 shell hook 自动安全跳过不覆盖，支持幂等卸载；
3. 在 `hooks/pre-tool-guard.mjs` 增加显式 opt-in 配置 `workflow.guardDestructiveGit`（默认 `false`），按需拦截不可逆危险 Git 命令（`git reset --hard`、`git clean -fd`、`git push --force`/`-f`、`git branch -D`），放行安全替代命令（`git clean -nd`、`git push --force-with-lease`、`git reset --soft`）。
