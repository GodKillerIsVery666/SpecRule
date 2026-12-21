# 增量规格：spec-engine（v0.7.0 跨模型交叉实测短板修复）

## ADDED Requirements

### Requirement: Python Unittest Dotted-Module Target Resolution & Anti-Shadowing Whitelist
`parseSafeTargetedRedCommand` 与 `extractExplicitTestFilesFromCommand` MUST 共享同一解析函数，在严格安全围栏下支持 `python|python3|py [-B] -m unittest` 的点号模块/类/方法目标与 Windows 反斜杠文件路径。

#### Scenario: [S1] 合法 Python unittest 点号目标与别名放行并正确映射测试文件
- **WHEN** 仓内存在非软链测试文件 `tests/test_signed_auth.py`（有或无 `tests/__init__.py` 的 PEP 420 命名空间包），并执行 `python -m unittest tests.test_signed_auth -v`、`py -m unittest tests.test_signed_auth.TestAuth.test_s1`、`python3 -B -m unittest tests.test_signed_auth -f` 或 Windows 反斜杠路径 `python -m unittest tests\test_signed_auth.py`
- **THEN** `parseSafeTargetedRedCommand` 放行并返回 `shell: false` 可执行元组，且 `extractExplicitTestFilesFromCommand` 将点号目标解析映射为规范相对路径 `tests/test_signed_auth.py`。

#### Scenario: [S2:security] 非测试模块、标准库遮蔽、双下划线、软链逃逸与危险参数被硬拒
- **WHEN** 命令包含标准库/内置模块（如 `os`、`subprocess`、`http.server`、`builtins`、`antigravity`）、无 `__init__.py` 且首段非 `tests`/`test_*` 的命名空间目录（包括 `test.test_x` 遮蔽标准库 `Lib/test`）、仓内非测试生产模块（`src.auth.token`）、`__` 开头段（`tests.__init__`、`tests.test_a.__class__`）、超过 2 段尾随类/方法名、软链目录/文件逃逸、或给 `unittest` 传入 `-k`/`-c`/`--test-name-pattern=`/`-s`/`-p` 及 shell 元字符
- **THEN** `parseSafeTargetedRedCommand` 返回 `null` 拒绝放行，且 `extractExplicitTestFilesFromCommand` 返回空数组。

### Requirement: Single-File Probe Guidance Consistency & Actionable Multi-File Error
`strict` 档探针指引在 `.review-brief.md`、`protocol.ts`（同步生成 `AGENTS.md`/`CLAUDE.md`）与 `skills/specrule-review/SKILL.md` MUST 明确对齐硬限“1 个探针文件（2–4 用例、≤12 断言、≤150 行）”，且 `PROBE_TOO_LARGE` 报错 MUST 列出冲突文件名。

#### Scenario: [S3] 统一单文件探针文案与冲突文件名提示
- **WHEN** 生成 `strict` 档 `ReviewPlan`、`renderManagedInstructionBody` 及 `specrule-review/SKILL.md`，或在 `.probes/` 放置 2 个探针文件执行 `specrule probe`
- **THEN** 指引文案明确包含单文件限制（`1` file / `2-4` cases / `<=12` assertions / `<=150` lines）且不再出现易误导的 `"2-3 executable adversarial probes"` 或 `"write >=2 probes"`；多文件 `PROBE_TOO_LARGE` 报错明确列出冲突的探针文件名。

### Requirement: Pure-Java Static Test Counting & Comment-Safe Negative Assertion Coverage
`countTestCases` 与 `computeDiffToTestAudit` MUST 准确统计纯 Java 无注解零参 `void test_*()` 方法及无前缀 `assertThrows*`/`expectThrows*` 负向断言，同时避免与 JUnit `@Test` 双计或误计辅助/禁用/注释代码。

#### Scenario: [S4] 纯 Java 无注解静态测试方法与 JUnit 注解方法精确去重统计
- **WHEN** 对包含纯 Java `static void test_s1() {}`、`public static void test_s2() throws Exception {}`、`void test_s3() {}` 以及 `@Test public void test_s4() {}` 的 Java 测试文件调用 `countTestCases`
- **THEN** 每个有效测试方法精确计 1 次（`@Test` 标注的 `test_*()` 不重复双计）。

#### Scenario: [S5:edge] Java 私有/带参辅助、禁用注解与注释字符串内假方法不误计
- **WHEN** Java 测试文件包含 `private static void test_helper() {}`、`static void test_param(String x) {}`、`@Disabled static void test_off() {}`、`@Ignore void test_skip() {}` 以及注释或字符串内的 `static void test_fake() {}`
- **THEN** `countTestCases` 均不将其计入用例数。

#### Scenario: [S6:edge] 无前缀 assertThrows/expectThrows 计入负向覆盖且排除 assertDoesNotThrow 与注释
- **WHEN** `computeDiffToTestAudit` 审计包含 `assertThrowsIllegalArg(...)`、`expectThrows(...)`、`assertDoesNotThrow(...)`、注释 `// assertThrows(...)` 以及 Rust `#[should_panic]` 的测试变更
- **THEN** `assertThrows*`/`expectThrows*` 与 Rust `#[should_panic]` 正确计入 `addedNegativeAssertions`，而 `assertDoesNotThrow(...)` 与注释内的假断言不被计入。

### Invariant: Python `unittest` 点号白名单绝不得放行任意标准库/内置/非测试模块执行、软链或仓外路径逃逸及危险 CLI 参数注入，且纯 Java 计数与负向覆盖补齐绝不得破坏既有 8 语言单测与 `CONTRACT_TEST_SHRINK` 基线。
