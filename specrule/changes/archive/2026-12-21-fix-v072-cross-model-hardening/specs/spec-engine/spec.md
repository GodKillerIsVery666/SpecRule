# Delta Spec: spec-engine

## ADDED Requirements

### Requirement: ESM 缺失命名导出编译期 RED 识别与防伪造校验
`classifyRedOutput` 与 `recordRedReceipt` MUST 将 Node/V8/Bun ESM 纯 TDD 缺失命名导出 `SyntaxError` 识别为合法 `weak` 编译期 RED，同时严格拒绝真实语法错误与伪造输出。

#### Scenario: [S1] Node/Bun ESM 缺失命名导出归类为合法 weak RED
- **GIVEN** 测试文件以 `import { toUniqueSlug } from '../src/slug.mjs'`（或别名 `import { foo as bar } from '../src/a.mjs'`）导入尚未实现的导出
- **WHEN** 执行 `specrule verify <id> --red` 且运行器仅报行锚定 ESM 缺导出 `SyntaxError`
- **THEN** `classifyRedOutput` 返回 `quality: "weak"` 且 `recordRedReceipt` 校验原导出名与模块说明符匹配后成功写入 RED 回执

#### Scenario: [S2] 真实 SyntaxError 与伪造缺导出字符串必须被拒绝
- **GIVEN** 输出包含真实 `SyntaxError`/`ParseError`/`Unexpected token`，或测试未导入对应 `(moduleSpecifier, exportName)` 仅打印伪造 `SyntaxError: The requested module ... does not provide an export named ...`
- **WHEN** 执行 `classifyRedOutput` 或 `recordRedReceipt`
- **THEN** 必须判定为 `invalid` 并抛出 `RED_RECEIPT_INVALID`

### Requirement: 结构化 `--defer` 高危安全与数据损毁阻断门禁
`isBlockingDeferItem` 与 `recordChangeReview` MUST 在子句级拦截中英文具体高危安全与数据损毁类延后项，同时不误伤良性或显式否定的延后项。

#### Scenario: [S3] 具体安全与数据损毁类 `--defer`（含未修复/混合句/双重否定）硬拒绝
- **GIVEN** 审查提交 `--defer` 包含 `未修复鉴权绕过与SQL注入漏洞`、`无严重问题，但存在SQL注入`、`无XSS且存在SQL注入`、`并非没有越权`、`unfixed auth bypass`、`SQL injection vulnerability`、`not without privilege escalation` 或 `data loss`
- **WHEN** 执行 `specrule review` 或 `recordChangeReview`
- **THEN** 必须抛出 `REVIEW_DEFER_BLOCKING` 并以非零退出码拒绝

#### Scenario: [S4] 良性及显式否定 `--defer` 正常记录不误拒
- **GIVEN** 审查提交 `--defer` 为 `后续可补充审计指标统计与日志脱敏埋点，不影响核心账本费率正确性`、`依赖注入重构，无SQL注入`、`未发现SQL注入漏洞` 或 `no XSS vulnerability`
- **WHEN** 执行 `specrule review` 或 `recordChangeReview`
- **THEN** 必须放行并写入 `evidence.md` 的 Deferred Items

### Requirement: 纯 JDK Java `throw new AssertionError(` 同源断言计数
`red-receipt.ts` 与 `change-manager.ts` MUST 共用同一套经过注释/字符串/Java 文本块脱敏的断言识别逻辑，支持纯 JDK `throw new AssertionError(` 且拒绝空壳自定义短别名。

#### Scenario: [S5] 纯 JDK AssertionError 计数一致且注释/文本块/短别名不误计
- **GIVEN** 无 JUnit 依赖的 Java 测试包含单行 `if`、多行 `if` 或 `try/catch` 内的 `throw new AssertionError(...)` 与 `throw new java.lang.AssertionError(...)`，同时包含注释、`"""..."""` 文本块内的伪断言及自定义短别名 `assertEq`/`assertRejects`
- **WHEN** 调用 `countAssertionsInTestContent`、`extractAssertionTokens` 或 `verify --red`
- **THEN** 仅真实代码中的 `throw new (java.lang.)?AssertionError(` 与标准断言被计入，`change-manager` 与 `red-receipt` 计数完全一致，伪断言与短别名计数为 0

### Requirement: 废弃变更与工作树切片的原子 fail-closed 清理闭环
`worktree remove` 与 `abandon` MUST 阻止切片静默遗漏与孤儿工作树/分支泄露。

#### Scenario: [S6] worktree remove 遇活切片 fail-closed 并支持 --all-slices 原子清理
- **GIVEN** 变更存在活跃 `worktreeSlices` 且无主 `worktree`
- **WHEN** 不带 `--slice` 执行 `specrule worktree remove <id>`
- **THEN** 必须以 `WORKTREE_ERROR` 失败并列出活跃切片与 `--slice`/`--all-slices` 提示；传 `--all-slices` 时先全量预检 dirty/unmerged 再统一清理（dirty 项无 `--force` 时全部不删）

#### Scenario: [S7] abandon 自动清理干净工作树并对 dirty/未合并工作树 fail-closed
- **GIVEN** 变更关联有活跃 worktree/slice
- **WHEN** 执行 `specrule abandon <id>`
- **THEN** 若全部工作树 clean 且分支无未合并提交，先清理工作树与分支再移入 `abandoned/` 并删除锚点；若存在 dirty（含 untracked）或未合并提交，必须抛出 `WORKTREE_ACTIVE` 且保持原变更目录与锚点完全不变

#### Scenario: [S8] abandon --force 先落盘 fsync SHA 审计再强删且禁止自删当前工作树
- **GIVEN** 变更关联有 dirty 或含未合并提交的工作树
- **WHEN** 在主仓库执行 `specrule abandon <id> --force`
- **THEN** 必须先将待删分支与 HEAD SHA 落盘并 fsync 到 `abandoned.json`，待全部工作树与分支删除成功后再移入 `abandoned/`；若当前目录位于待删工作树内部则 fail-closed 拒绝

### Invariant: ESM 缺失导出放行、安全类 `--defer` 拦截、纯 JDK 断言识别与 `abandon`/`worktree remove` 切片清理均必须严格遵循 fail-closed 原则，不得通过注释/字符串/伪造输出或部分清理失败绕过任何确定性门禁。
