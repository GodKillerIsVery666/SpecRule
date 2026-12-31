# Proposal: v0140-update-doctor-hook-sync

## Why
- `specrule update` 目前在 `installToolAdapters` 写完 `protocol.json` 之后再执行 `saveConfig` 写入 `config.yaml`，导致 `config.yaml` 时间戳晚于 `protocol.json` 约 100ms，`session-start` 每次误报 `Notice: specrule/config.yaml was edited after protocol.json`。
- `specrule doctor` 仅校验 Claude 钩子 SHA-256 而漏检 Antigravity 插件钩子/清单漂移；`specrule update --dry-run` 仅统计技能文件而遗漏漂移/缺失/残留的托管钩子。

## What Changes
- 调整 `installToolAdapters` 与 `runUpdateCommand` 落盘顺序，确保全量路径校验通过后先落盘 `config.yaml` 再原子写入 `protocol.json`（保持失败时 `config.yaml` 零变更与 `protocol.json` 单次写入）。
- 为 `doctor` 补齐 `inspectAntigravityPluginAndHooks` 校验（含 `--local` 跟踪豁免与 `doctor --fix` 软链预检），并在 `update --dry-run` 中精确统计 Claude 与 Antigravity 钩子及插件清单的 `created`/`updated`/`unchanged`/`pruned`。
