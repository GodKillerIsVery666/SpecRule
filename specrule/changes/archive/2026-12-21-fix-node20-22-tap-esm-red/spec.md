# Micro Spec: fix-node20-22-tap-esm-red

## Goal
兼容 Node 20/22 非 TTY `node --test` 默认 TAP 报告器的 `# ` 诊断前缀，使 `# SyntaxError: The requested module '...' does not provide an export named '...'` 被正确归类为合法 `weak` 编译期 RED。

#### Scenario: [S1] TAP 报告器缺失命名导出归类为合法 weak RED
- **WHEN** `node --test --test-reporter=tap` 输出 `# SyntaxError: The requested module '../src/slug.mjs' does not provide an export named 'toUniqueSlug'`
- **THEN** `classifyRedOutput` 返回 `weak` 且 `recordRedReceipt` 校验静态导入后正常落盘

#### Scenario: [S2] TAP 报告器真实语法错误或伪造导出报错必须被拒绝
- **WHEN** TAP 输出 `# SyntaxError: Unexpected token '}'` 或针对已导出符号打印伪造 `# SyntaxError: ...`
- **THEN** 判定为 `invalid` 并抛出 `RED_RECEIPT_INVALID`

### Invariant: 放行 TAP `# ` 前缀仅限于行锚定 ESM 缺失命名导出格式，绝不得放行任何真实 `SyntaxError`/`ParseError`/`Unexpected token` 或伪造导出报错。
