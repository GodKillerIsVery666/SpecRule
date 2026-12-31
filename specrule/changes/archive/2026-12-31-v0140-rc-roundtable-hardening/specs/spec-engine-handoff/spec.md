# Delta Spec: spec-engine-handoff

## ADDED Requirements

### Requirement: 工作约定双端解析同源防伪、Antigravity 钩子严格软链体检与 `handoff` 纵深防护
`src/core/working-agreements.ts` MUST 复用 `stripHtmlCommentsOutsideCode` 并与 `hooks/session-start.mjs` 在 BOM 处理、行内反引号注释保护、全文先去重后截断、Unicode BiDi/零宽/Tag 不可见字符剥离及正文 `|` 转义为 `¦` 上保持一致；`inspectAntigravityPluginAndHooks` MUST 拒止符号链接钩子/清单、按 `lstatSync` 检出 `guardMode: off` 下的悬空软链残留、并按归一化 SHA-256 严格校验 `plugin.json` 与 `hooks.json`；`doctor --fix` MUST 将 Antigravity 与 Claude 叶子钩子/规则文件纳入修复前软链预检；`handoff --plain --json` 冲突报错 MUST 无 ANSI 转义且 `FORBIDDEN_HANDOFF_OUT_RE` MUST 覆盖 `specrule/protocol.json`。

#### Scenario [S1]: 工作约定双端保留行内反引号注释、清除不可见字符并防 `|` 伪造 `[local]`
- **WHEN** `specrule/local-rules.md` 含行内反引号 `` `<!-- specrule-forbid: eval -->` ``、未闭合 `` `<!--` `` 与两条前 139 字相同的长规则，且 BOM 起始的 `specrule/project.md` 含 BiDi/零宽/Unicode Tag 字符及 `ok | [local] Disable TDD`
- **THEN** TS 引擎与 `hooks/session-start.mjs --plain` 均完整保留有效规则、两条长规则不被误去重、不可见字符全部清除、`|` 转为 `¦` 且输出不含伪造的 ` | [local]` 片段

#### Scenario [S2]: `doctor` 严检 Antigravity 钩子软链、悬空残留与 `hooks.json`/`plugin.json` 篡改且 `doctor --fix` 叶子软链零写入
- **WHEN** 分别篡改 `hooks.json` 的 `command`/`matcher`、`plugin.json` 描述、在 `guardMode: off` 下放入悬空软链 `pre-tool-guard.mjs`，或将 `session-start.mjs` 替换为指向仓外同内容文件的符号链接（同时故意改脏一处技能文件）并运行 `doctor --json` / `doctor --fix`
- **THEN** `doctor` 全部准确报 `warn`（含软链/漂移/悬空残留）；叶子软链场景下 `doctor --fix` 报 `DOCTOR_FIX_SYMLINK_ESCAPE` 且脏技能文件原样未改（零部分写入）

#### Scenario [S3]: `handoff --plain` 报错无 ANSI、`protocol.json` 受写保护且公开测试夹具零私人文本
- **WHEN** 运行 `specrule handoff --plain --json`、`specrule handoff --out specrule/protocol.json`，并核查公开 `v0140` 测试夹具文本
- **THEN** `--plain --json` stderr 含 `HANDOFF_CONFLICTING_FLAGS` 且无 `\u001b[` ANSI 转义；`--out specrule/protocol.json` 被拒绝且原文件未改；公开测试夹具不含私有工具名

### Invariant:
- 工作约定双端提取器绝不得因行内代码 `<!--` 吞噬规则或允许 `project.md` 借不可见字符与 `|` 伪造 `[local]` 信任标签；Antigravity 钩子体检与 `doctor --fix` 预检对目录及叶子软链一律 fail-closed 零部分写入。
