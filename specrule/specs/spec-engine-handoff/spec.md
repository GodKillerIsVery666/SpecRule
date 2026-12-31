# Specification: spec-engine-handoff

## Requirements

### Requirement: Zero-Noise Default Behavior on Unconfigured Repositories
On a freshly initialized repository (`specrule init`) with no `specrule/local-rules.md` and untouched placeholder `specrule/project.md`, working agreements extraction MUST return `[]` and emit zero extra lines across `handoff`, `session-start.mjs`, `new`, and `context`.

#### Scenario [S4]: Emits zero working-agreement lines on default initialized repo
- **WHEN** a repo is initialized via `specrule init` without editing `specrule/project.md` or creating `specrule/local-rules.md`
- **THEN** `collectWorkingAgreements` returns `[]`, `buildHandoffSummary().workingAgreements` is `[]`, and `hooks/session-start.mjs --plain` omits any `Working Agreements` line

### Requirement: `specrule handoff --plain` 兼容选项、参数互斥与 Antigravity 插件清单写保护
`specrule handoff` MUST 接受 `--plain` 选项作为默认纯 Markdown 输出的显式别名（与 `session-start.mjs --plain` 参数约定保持一致，含顶部 `Working Agreements` 与变更上下文），并在同时传入 `--plain` 与 `--json` 时返回非零退出码与 `[HANDOFF_CONFLICTING_FLAGS]` 错误且严格零磁盘写入；`writeHandoffFileSafely` 的受保护路径正则 `FORBIDDEN_HANDOFF_OUT_RE` MUST 同时拦截 `.agents/plugins/specrule/plugin.json` 与 `.agents/plugins/specrule/hooks.json`。

#### Scenario [S1]: `specrule handoff --plain` 输出含工作约定的纯 Markdown 且与默认行为等价
- **WHEN** 在含私有 `specrule/local-rules.md` 与活跃变更的临时仓中分别运行 `specrule handoff` 与 `specrule handoff --plain`（以及 `specrule handoff --plain --temp`）
- **THEN** 二者均退出码 0、输出不含 ANSI 转义的纯 Markdown 摘要（包含 `Working Agreements` 条目与变更进度），`--plain --temp` 正常写入系统临时目录文件且仓库零污染

#### Scenario [S2]: `--plain --json` 互斥 fail-closed 零写入且 `--out` 拒绝覆盖 Antigravity 插件清单
- **WHEN** 运行 `specrule handoff --plain --json --out handoff-should-not-exist.md`，以及分别运行 `specrule handoff --out .agents/plugins/specrule/plugin.json` 与 `specrule handoff --out .agents/plugins/specrule/hooks.json`
- **THEN** `--plain --json` 返回非零退出码、stderr 包含 `HANDOFF_CONFLICTING_FLAGS` 且目标文件未被创建；两个 Antigravity 插件清单目标均被拒绝覆盖并保持原内容字节不变

### Invariant:
- `specrule handoff --plain` 与 `--json` 互斥时必须先于任何 `--out`/`--temp` 落盘前 fail-closed 中止，且 `FORBIDDEN_HANDOFF_OUT_RE` 必须覆盖 `.agents/plugins/specrule/` 下全部插件清单、钩子与规则文件。
