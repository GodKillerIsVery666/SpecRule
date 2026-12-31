# Proposal: v0140-rc-roundtable-hardening

## Why
- `v0.14.0` 四模型封版首轮圆桌审计（氖/氦/Opus 5.6/Fable 5.2）检出 5 项 `MEDIUM` 与若干共性 `LOW` 缺口：`working-agreements.ts` 朴素注释解析与 `session-start.mjs` 分歧、Unicode BiDi/零宽/Tag 字符与 `|` 伪造 `[local]` 风险、`doctor-health.ts` 对 Antigravity 钩子软链/悬空残留/命令与 `plugin.json` 校验过宽、`doctor-fix.ts` 叶子软链预检漏项、`handoff --plain` 冲突报错含 ANSI 及 `protocol.json` 未受 `--out` 保护，以及两条公开测试夹具误混入私人 `cccli` 示例文本。

## What Changes
- 统一 `working-agreements.ts` 与 `hooks/session-start.mjs` 复用 `stripHtmlCommentsOutsideCode`、剥离 Unicode BiDi/零宽/Tag 不可见字符、转义正文 `|` 为 `¦`、先全文去重后截断、修复卷根 `isRealInsideRoot` 与 `fstatSync` 校验。
- 强化 `doctor-health.ts` 与 `doctor-fix.ts` 对 Antigravity/Claude 钩子与清单的软链拒止、悬空残留识别、哈希对齐与叶子软链零部分写入预检；收紧 `sync-helpers.ts` / `install-ops.ts` / `handoff.ts` 边界并清洗两条测试夹具占位文本。
