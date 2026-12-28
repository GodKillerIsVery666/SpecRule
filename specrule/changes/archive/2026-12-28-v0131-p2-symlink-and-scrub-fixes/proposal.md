# Proposal: v0.13.1 P2 Symlink Cache Eviction & MCP Error Scrubbing

- **Change ID**: `v0131-p2-symlink-and-scrub-fixes` | **Mode**: `full`
- **In Scope**: 收口 `v0.13.0` 预留的 2 项 P2 边角加固：① `buildEffectiveEntries`（`src/core/spec-index/store-sync.ts`）彻底剔除已入库但后续被替换为软链/目录联接、隐藏目录或路径穿越键的活规范缓存条目；② `src/core/mcp/security.ts` 的 `SECRET_TOKEN_RE` 完整吞掉 `Bearer` 尾部的 Base64 `=` 填充字符，`src/core/mcp/cli-error-extract.ts` 对 `failedCmd.label` 同步执行脱敏与长度封顶。
- **Out of Scope**: 不改任何公共 CLI 契约、不新增依赖、不碰 12 个冻结门面。
- **Living Specs**: 仅作为 `specrule/specs/spec-engine/spec.md` 增量，严守既有活规范安全边界与零误报不变量。
