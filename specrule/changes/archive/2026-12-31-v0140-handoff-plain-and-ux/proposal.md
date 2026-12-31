# Proposal: v0140-handoff-plain-and-ux

## Why
- `hooks/session-start.mjs` 与 `hooks/pre-tool-guard.mjs` 均采用 `--plain` 约定，而 `specrule handoff --plain` 目前报未知选项错误，导致自动化脚本与跨模型交接命令不统一。
- `handoff --out` 的受保护路径黑名单覆盖了 `.agents/plugins/specrule/hooks` 与 `rules`，尚未覆盖同目录下的 `plugin.json` 与 `hooks.json`。

## What Changes
- 为 `specrule handoff` 增加 `--plain` 选项（与默认纯 Markdown 输出等价），并对 `--plain` 与 `--json` 混用实施 fail-closed 报错（`HANDOFF_CONFLICTING_FLAGS`，零磁盘写入）。
- 将 `.agents/plugins/specrule/plugin.json` 与 `hooks.json` 纳入 `FORBIDDEN_HANDOFF_OUT_RE` 写保护清单。
