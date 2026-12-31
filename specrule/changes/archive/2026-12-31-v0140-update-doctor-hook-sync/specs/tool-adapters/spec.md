# Delta Spec: tool-adapters

## ADDED Requirements

### Requirement: `update` 落盘时序消除 `protocol.json` 误报、Antigravity 钩子漂移体检与 `--dry-run` 钩子预演
`specrule update` MUST 在所有适配器路径安全校验与文件写入成功后先持久化 `specrule/config.yaml` 再写入 `specrule/protocol.json`，使 `protocol.json` 修改时间严格不早于 `config.yaml` 且失败时保持 `config.yaml` 零变更；`specrule doctor` MUST 像校验 Claude 钩子一样校验 Antigravity 插件的 `session-start.mjs`、`pre-tool-guard.mjs`、`plugin.json`、`hooks.json` 与 `rules/AGENTS.md`（支持 `--local` 跟踪跳过与 `doctor --fix` 精确自愈）；`specrule update --dry-run` MUST 在严格零写入且对符号链接逃逸 fail-closed 的前提下，将 Claude 与 Antigravity 托管钩子与插件清单的计划新建、更新、未变与残留裁剪精确计入 `created`/`updated`/`unchanged`/`pruned`。

#### Scenario [S1]: `specrule update` 保持 `protocol.json` 不早于 `config.yaml` 消除误报且失败不污染 `config.yaml`
- **WHEN** 在含 `claude,antigravity` 的临时仓执行 `specrule update` 并运行 `hooks/session-start.mjs --plain`；另在负向用例中将 `.claude/hooks` 替换为指向仓外的符号链接后执行 `specrule update --lang en`
- **THEN** 正常更新后 `protocol.json` 的 `mtimeMs >= config.yaml` 的 `mtimeMs`、`writtenFiles` 仅含 1 次 `specrule/protocol.json` 且 `session-start` 不再输出 `edited after` 提示；符号链接逃逸场景返回非零退出码且 `config.yaml` 字节未改

#### Scenario [S2]: `specrule doctor` 检出 Antigravity 钩子/清单漂移与残留并支持 `--fix` 自愈及 `--local` 豁免
- **WHEN** 篡改 `.agents/plugins/specrule/hooks/session-start.mjs`、破坏 `hooks.json` 或在 `guardMode: off` 下残留 `pre-tool-guard.mjs` 并运行 `specrule doctor --json` 与 `specrule doctor --fix --json`；另在 `--local` 模式下测试已 Git 跟踪的 Antigravity 钩子
- **THEN** 只读 `doctor` 准确报告 `Adapter: Antigravity` 为 `warn` 并列出漂移/残留路径且不修改磁盘；`doctor --fix` 精确恢复至与内置钩子 SHA-256 一致且二次体检全绿；`--local` 下已跟踪钩子跳过不误报

#### Scenario [S3]: `specrule update --dry-run` 零写入精确报告 Claude/Antigravity 钩子计划变更并阻断符号链接逃逸
- **WHEN** 篡改 Claude 与 Antigravity `session-start.mjs`、删除 Antigravity `pre-tool-guard.mjs`（以及在 `guardMode: off` 下保留残留 `pre-tool-guard.mjs`）后执行 `specrule update --dry-run --json`；另在负向用例中将 Antigravity 钩子替换为指向仓外的符号链接
- **THEN** 正常 `--dry-run` 返回退出码 0、在 `updated`/`created`/`pruned` 中精确列出对应钩子路径且磁盘零写入；仓外符号链接钩子返回非零退出码

### Invariant:
- `specrule update` 在任何路径安全校验失败时严禁改动 `specrule/config.yaml`，成功时必须保证 `protocol.json` 仅写入一次且不早于 `config.yaml`；`doctor` 与 `update --dry-run` 对 Claude 与 Antigravity 托管钩子漂移检测保持一致且严格零写入。
