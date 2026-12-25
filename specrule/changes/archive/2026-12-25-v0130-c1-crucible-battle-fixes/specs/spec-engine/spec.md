# Delta Specification: spec-engine

## ADDED Requirements

### Requirement: MCP Structured Gate Error Code & Concise Message Unwrapping
`specrule finish --json` 在 STRICT 探针阻断时 MUST 输出顶层 `code: "PROBE_EVIDENCE_REQUIRED"`，且 `McpToolExecutor` MUST 优先透传子进程顶层 `code`（如 `QUICK_BOUNDARY_CHECK_REQUIRED`、`QUICK_ESCALATION_REQUIRED`、`PROBE_EVIDENCE_REQUIRED`）与简洁可读的 `reasons`/`next` 摘要，MUST NOT 退化为 `E_CHILD_FAILED` 或把截断的原始 JSON 塞进 `message`。

#### Scenario [S1]: MCP 精准透传顶层门禁错误码与简洁摘要
- **WHEN** `specrule_finish` 触发 `QUICK_BOUNDARY_CHECK_REQUIRED`、`QUICK_ESCALATION_REQUIRED` 或 `PROBE_EVIDENCE_REQUIRED`（含前置 `MISSING_SCENARIO` 告警）
- **THEN** MCP `structuredContent.code` 精确等于对应门禁码且 `message` 为简洁人类可读摘要（不以原始 `{` JSON 块开头）

### Requirement: Compiled Bytecode Exclusion in Production File Classification
`isProductionSourcePath` MUST 过滤 `__pycache__/`、`.pytest_cache/` 以及 `.pyc`/`.pyo`/`.class`/`.o`/`.pdb` 等编译字节码产物，防止运行时生成的临时字节码污染 `changedProdFiles` 与风险档判定。

#### Scenario [S2]: Python 与 Java 字节码产物被排除出生产变更清单
- **WHEN** 仓库产生 `src/__pycache__/calc.cpython-314.pyc`、`out/Main.class` 与真实 `src/calc.py`
- **THEN** `isProductionSourcePath` 对字节码返回 `false`，对真实源码 `src/calc.py` 仍返回 `true`

### Requirement: Python Leading Indented Body Comment Scenario Traceability
`scanScenarioTraceability` MUST 识别 Python `def test_*:` 函数体内首条可执行语句前的缩进 `# [Sn]` / `@spec Sn` 注释，同时严禁误捕获函数体深处或后续相邻函数的注释。

#### Scenario [S3]: Python 方法体首部缩进注释追溯且不越界污染
- **WHEN** Python `def test_s1_case(self):` 首行缩进写 `# [S1]`（在首条可执行语句前）
- **THEN** `[S1]` 正确映射；写在函数体可执行语句之后或已跳出缩进的注释不被误关联到前一个函数

### Requirement: Inline & Post-Block `assert` Counting
`countAssertionsInTestContent` MUST 识别 Java/Python 单行 `{ assert ...; }`、分号后 `; assert ...` 与块后 `} assert ...` 断言语句，同时严禁误匹配普通标识符或注释/字符串中的 `assert`。

#### Scenario [S4]: Java 单行方法与 post-catch `assert` 准确计数且拒绝伪匹配
- **WHEN** Java 测试方法写 `static void test_s1() { assert ok; }` 或 `try { ... } catch (Exception e) { th = true; } assert th;`
- **THEN** `countAssertionsInTestContent` 准确计为 2；注释 `// assert x`、字符串 `"assert x"` 与变量名 `my_assert = 1` 计为 0
