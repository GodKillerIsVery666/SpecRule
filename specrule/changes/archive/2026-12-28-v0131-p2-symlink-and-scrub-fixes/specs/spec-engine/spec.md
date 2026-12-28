# spec-engine 增量规范（Delta Spec）

> 增量引用模式：仅记录相对 `specrule/specs/spec-engine/spec.md` 的新增条款与场景。

## Invariants
- `buildEffectiveEntries` 绝不得仅凭 `fs.existsSync` 放行软链、目录联接（junction）、隐藏目录或穿越键对应的陈旧 `spec-index.json` 缓存条目；MCP 脱敏器绝不得在 `Bearer` Base64 token 后残留 `=` 填充或在 `failedCmd.label` 中泄漏 ANSI/路径/凭据。

## ADDED Requirements

### Requirement: Symlink-Safe Effective Living-Spec Index Loading
`buildEffectiveEntries` MUST 仅以经 `readSafeLivingSpecMarkdown` 与非软链目录校验通过的活规范为基础合并 `spec-index.json` 历史索引，立即驱逐后续被替换为软链/目录联接、隐藏目录或非法路径键的缓存条目。

#### Scenario [S1]: Evict previously indexed living spec replaced by symlink or junction
- **GIVEN** 能力域 `sec-cap` 已通过正常流程写入 `specrule/spec-index.json`（含 `guardrailScopes` 与 `invariants`），随后 `specrule/specs/sec-cap` 被替换为指向仓外目录的目录联接/软链，或 `spec-index.json` 中混入 `.hidden` / `../escape` 非法键
- **WHEN** 调用 `buildEffectiveEntries` 或 `querySpecContext`
- **THEN** 仅返回合法非软链活规范，`sec-cap` 及其旧 `guardrailScopes`/不变量与非法键全部被驱逐（0 泄漏），合法同级活规范保持完整

### Requirement: Complete Bearer Padding Redaction and Command Label Scrubbing
`SECRET_TOKEN_RE` MUST 完整脱敏带尾部 `=`/`==` Base64 填充的 `Bearer` 令牌，且 `extractCliErrorMessage` MUST 对 `failedCmd.label` 执行脱敏清洗与长度封顶。

#### Scenario [S2]: Redact Bearer Base64 padding and scrub malicious failedCmd.label
- **GIVEN** 测试失败输出包含 `Bearer dG9rZW4xMjM0NTY3OA==`、`Bearer abcdefghijkl=` 等带填充令牌，且 `failedCmd.label` 含 ANSI 转义、宿主机路径、Bearer 令牌与超长换行内容
- **WHEN** 调用 `scrubCommandOutputForMcp`、`sanitizeErrorText` 或 `extractCliErrorMessage`
- **THEN** 所有 `Bearer` 令牌及尾部 `=`/`==` 被整体替换为 `<redacted>`（无残留 `=`），且输出中的 `label` 不含 ANSI/控制符、宿主机路径、凭据或换行且长度 `<= 64` 码点
