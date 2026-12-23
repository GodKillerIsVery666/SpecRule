# Delta Spec: spec-engine

## ADDED Requirements

### Requirement: 零仓库污染只读交接命令 specrule handoff
`specrule handoff [change-id]` MUST 以严格只读方式汇总活跃变更阶段、任务进度、`evidenceStatus`、`specHash` 与验证指纹新鲜度、活规范不变量、Git 工作区脏文件概览与下一步建议，默认输出至 stdout（支持 `--json` 与 `--temp` 写入系统临时目录），严禁写入仓库目录或修改任何 Git 跟踪文件。

#### Scenario [S1]: handoff 默认输出 stdout 且 --temp 仅写系统临时目录保持仓库零污染
- **WHEN** 在含活跃变更的临时 Git 仓库中运行 `specrule handoff <id> --json` 与 `specrule handoff <id> --temp`
- **THEN** 返回退出码 0，JSON 包含 `changeId`、`phase`、`verificationFreshness`、`specHash`、`invariants`、`nextStep`；`--temp` 输出位于系统 `os.tmpdir()` 下的路径；仓库 `git status --porcelain` 在调用前后完全一致、无任何新增文件

#### Scenario [S2]: handoff 拒绝写入仓库敏感路径并在变更缺失时优雅报错
- **WHEN** 调用 `specrule handoff <id> --out specrule/.stores/leak.md` 或 `.git/leak.md` 或传入不存在的 `change-id`
- **THEN** 均返回非零退出码且不在受保护路径创建任何文件

### Requirement: 跨宿主可选 L1 Git pre-commit 护栏（绝不覆盖用户既有钩子）
`specrule git-guard <install|uninstall|status>` MUST 通过可幂等卸载的托管标记段为普通 Git 仓库安装跨平台 `pre-commit` 守卫（拦截提交 `specrule/changes/*/.probes/*`、`docs/plans/*`、`openspec/changes/*`、`specrule/.stores/*` 与 `specrule/stores.lock`），遇 Husky、自定义 `core.hooksPath` 或非 shell 既有 hook MUST 安全跳过并给出提示，绝不覆盖用户脚本。

#### Scenario [S3]: git-guard 安装后真实拦住 .probes 与冲突目录提交且无损保留既有用户钩子
- **WHEN** 在已有自定义 `#!/bin/sh` `pre-commit` 钩子的仓库执行 `specrule git-guard install`，随后分别暂存并尝试提交 `specrule/changes/c1/.probes/a.test.ts`、`docs/plans/x.md` 及正常 `src/ok.ts`，最后执行 `specrule git-guard uninstall`
- **THEN** 暂存 `.probes/` 与 `docs/plans/` 的 `git commit` 均被 `pre-commit` 拒绝（退出码非 0），正常 `src/ok.ts` 提交成功；`uninstall` 后仅移除托管段并 100% 保留用户原有 `pre-commit` 内容

#### Scenario [S4]: 遇 Husky、自定义 core.hooksPath 或非 shell 钩子时安全跳过绝不覆盖
- **WHEN** 仓库配置了 `core.hooksPath`（如 `.husky`）或既有 `pre-commit` 为 `#!/usr/bin/env python3` 时执行 `specrule git-guard install --json`
- **THEN** 返回明确跳过状态（`skipped`），既有钩子内容字节级不变

### Requirement: PreToolUse 显式可选危险 Git 命令护栏
`workflow.guardDestructiveGit`（默认 `false`）在 `specrule/config.yaml` 显式设为 `true` 时，`hooks/pre-tool-guard.mjs` MUST 拦截高危不可逆 Git 命令（`git reset --hard`、`git clean -fd`/`-f`、`git push --force`/`-f`、`git branch -D`），同时放行安全变体（`git clean -nd`、`git push --force-with-lease`、`git reset --soft`、`git status`）；当 `guardDestructiveGit` 未开启（默认 `false`）时保持 100% 放行零误伤。

#### Scenario [S5]: guardDestructiveGit 默认关闭放行、开启后精准拦截高危 Git 命令并放行安全替代
- **WHEN** 在 `guardMode: block` 仓库中分别测试 `guardDestructiveGit: false`（默认）与 `guardDestructiveGit: true` 下的高危 Git 命令与安全替代命令
- **THEN** 默认关闭时全部放行；开启后 `git reset --hard`、`git clean -fd`、`git push --force`、`git -C sub push -f`、`git branch -D` 均被拦截（`deny` / `--plain` exit 2），而 `git clean -nd`、`git push --force-with-lease`、`git reset --soft` 均放行

## Invariants

### Invariant: L1 Git 守卫零覆盖且 handoff 绝对只读
`specrule handoff` 严禁在仓库内产生任何未请求落盘副作用；`specrule git-guard` 严禁覆盖用户既有 hook、Husky 或自定义 `core.hooksPath`，且不得影响既有 23 个子命令与 `tools` 分级透明性。
