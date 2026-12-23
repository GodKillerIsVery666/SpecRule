# 变更提案：v0.10.4 `specrule doctor --fix` 安全白名单自愈

- **目标**：为 `specrule doctor` 新增默认只读（`dry-run`）、显式 `--fix` 触发的白名单自愈引擎：自动检测并安全修复（A）过期/缺失的适配器技能、托管规则块、托管 Hook 与 `--local` 排除块，以及（B）缺失/损坏/漂移的 `specrule/spec-index.json`（严格保留既有 `contractTests` 基线防缩水）；同时对过期活跃变更（stale changes）仅输出建议不自动删档。
- **安全边界与 Non-Goals**：沿用 `specrule/specs/spec-engine/spec.md` 与 `specrule/specs/tool-adapters/spec.md` 既有不变量；`--fix` 绝不修改业务代码、`tests/`、`.gitignore`（`--local` 下严禁触碰任何已跟踪文件）、不删除/归档活跃变更或冲突计划文件、不执行任何 `git` 写操作或远程网络同步、不绕过任何验证/契约/RED/探针门禁；重复执行严格幂等（第二次 `applied: []` 零写入），修复后强制重跑体检并在仍有 `fail` 时退出非零。
- **验证**：新增 `tests/v0104-doctor-fix.test.ts`（`[S1]`–`[S5]`）强 RED 守恒 + 独立盲测对抗探针 + 圆桌 `v73` 一致 `GO` + 全仓 `specrule finish`。
