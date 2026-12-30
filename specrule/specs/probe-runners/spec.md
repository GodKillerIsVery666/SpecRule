# Specification: probe-runners

## Requirements

### Requirement: Mechanically Verified TDD RED Receipts, Explicit Scenario Traceability, Living Contract Guards, and CLI Probe Receipts
SpecRule SHALL record tamper-evident TDD RED receipts (`specrule verify <id> --red`) capturing normalized test blocks and production token fingerprints and mechanically verifying RED-to-GREEN block preservation and production code change, scan explicit `[Sn]` / `@spec Sn` scenario tags on test declaration lines alongside a 3-line Diff-to-Test X-Ray, scaffold a 10-line micro `spec.md` (`[S1]`/`[S2]`/`Invariant`) in `quick` mode with a one-time exit-2 boundary gate and non-generic `--notes` enforcement on `verify --close`, bind historical `contractTests` with case-count baselines into `spec-index.json` blocking silent deletion or shrinkage (`CONTRACT_TEST_SHRINK`) while proactively injecting top `Invariant`s at session start, `new`, `verify`, and `.review-brief.md`, and execute isolated adversarial probes via `specrule probe <id>` (enforcing anti-empty checks, banning `tests/` imports, confirming production fingerprint immutability, writing `.probes/receipt.json`, gating `strict` subagent reviews with `PROBE_EVIDENCE_REQUIRED`, and supporting `--promote` into `tests/`).

#### Scenario [S1]: End-to-end SDD and TDD causal verification passes cleanly
- **GIVEN** a change with explicit `[S1]`/`[S2]` scenarios, a recorded RED receipt, matching test tags, intact bound living-spec contracts, and (for `strict`) a fresh passing `specrule probe` receipt
- **WHEN** `specrule verify <id>`, `specrule probe <id>`, `specrule review <id>`, and `specrule archive <id>` run
- **THEN** RED-to-GREEN conservation, traceability, contract integrity, and probe receipts all validate and the change archives cleanly with updated `spec-index.json` contract baselines

#### Scenario [S2]: Tampered RED assertions, shrunk living contracts, missing boundaries, or missing strict probes fail closed
- **GIVEN** an attempt to weaken a RED test block, shrink a bound historical contract test, close a `parsing-boundary` quick change without negative tests, or pass a `strict` subagent review without running `specrule probe`
- **WHEN** the corresponding CLI gate executes
- **THEN** the engine deterministically blocks with `RED_RECEIPT_INVALID`, `CONTRACT_TEST_SHRINK`, `QUICK_BOUNDARY_CHECK_REQUIRED` (exit `2`), or `PROBE_EVIDENCE_REQUIRED`

### Requirement: Zero-Dependency Lexical Scanner and Multi-Language Verification, Traceability & Probe Support
SpecRule SHALL use a zero-dependency lexical scanner (`src/core/lexer.ts`) to strip comments and match brace/block boundaries while preserving string, template, raw-string, and regex literals. Test path detection, scenario traceability, RED assertion extraction, verification command auto-detection, and probe execution SHALL support JS/TS, Python, Go, Rust, C, C++, C#, and Java/Kotlin cleanly, provide a universal `@spec Sn` comment traceability fallback for any other language, and NEVER route non-JS probe files to `node --test`.

#### Scenario [L1]: 词法状态机正确处理字符串内花括号、`https://` URL 与单行无大括号箭头函数测试
- **GIVEN** 包含 `expect('{').toBe('{')`、`'https://example.com/api'` URL 字面量以及单行无 `{}` 箭头函数 `it('[S1] one-liner', () => expect(1).toBe(1));` 的源码与测试文件
- **WHEN** 调用词法注释剥离、生产指纹归一化与 `extractTestBlocks`
- **THEN** `'https://example.com/api'` 保留完整不被 `//` 截断，含不成对花括号字面量的测试块边界精确闭合，且单行箭头函数测试块可被正确提取与守恒校验

#### Scenario [L2]: 通用测试路径识别覆盖 8 语言标准命名与目录约定且不误伤生产源码
- **GIVEN** `pkg/auth_test.go`、`test_calc.py`、`src/parser_test.cpp`、`tests/foo_test.c`、`Billing.Tests/TaxTests.cs`、`src/test/java/AuthTest.java` 与普通生产文件 `src/core/lexer.ts`
- **WHEN** 调用 `isTestSourcePath` 与 `isProductionSourcePath`
- **THEN** 全部测试文件被准确判定为测试路径且排除出生产路径，普通生产文件保持判定为生产路径

#### Scenario [L3]: 多语言场景追溯、RED 断言计数与全语言 `@spec Sn` 通用兜底
- **GIVEN** 分别用 Python（裸 `assert x == 1` + `unittest.TestCase`）、Go（`t.Run` + `require.Equal`）、Rust（`#[tokio::test]`）、C（`void test_x` + `TEST_ASSERT_EQUAL`）、C++（GoogleTest `TEST`/`TEST_F` + `EXPECT_EQ`）、C#（`[Fact]` + `Assert.Equal`）、Java（`@Test` + `Assertions.assertEquals`）以及任意小众语言（测试文件内带 `-- @spec S1` 注释）编写的测试文件
- **WHEN** 执行 `scanScenarioTraceability`、`extractTestBlocks` 与 `countAssertionsInTestContent`
- **THEN** 所有声明场景均正确映射到对应测试，各类断言均被准确计数且被跳过测试（如 `DISABLED_`、`[Fact(Skip=...)]`、`@Disabled`）仍被拦截，绝不对 C/C++/C#/Java 或小众语言产生假 `SCENARIO_TRACE_INCOMPLETE`

#### Scenario [L4]: 扩展验证命令自动探测覆盖 CMake（C/C++）、.NET（C#）与 Maven/Gradle（Java）
- **GIVEN** 分别包含 `CMakeLists.txt`、`App.csproj`/`App.sln`、`pom.xml` 或 `build.gradle` 的项目目录
- **WHEN** 调用 `detectProjectVerificationCommands`
- **THEN** 分别准确返回 `ctest`/`cmake`、`dotnet test`/`dotnet build`、`mvn test`/`mvn compile` 或 `gradle test`（含 `./gradlew` 优先）验证命令

#### Scenario [L5]: 多语言探针执行器支持 Go/Rust/C/C++/C#/Java 识别与分派，且绝不把非 JS 探针误喂给 `node --test`
- **GIVEN** 变更 `.probes/` 下放置 `sr_probe_auth_test.go`（含 `// specrule-probe-dir:` 或包目录）、`sr_probe_auth_test.rs`、`SrProbeAuthTests.cs` 或 `sr_probe_auth_test.cpp`
- **WHEN** 校验探针生产模块引用并执行 `specrule probe`（含无 `--cmd` 的负向边界与有 `--cmd` 的正向边界）
- **THEN** 各类生产导入（`use crate::`、`#include "..."`、`using App;`、`import com.app.*`）均被识别；Go 探针使用 `go test` 分派并在 `finally` 清理包内临时文件；对需显式命令的非 JS 探针若缺 `--cmd` 则报明确 `PROBE_RUNNER_REQUIRED` 错误而非静默调用 `node --test`

### Requirement: Lightweight Polyglot Probe Mounting and Python unittest Fallback
`specrule probe` SHALL automatically fall back to Python's stdlib `unittest` using an `importlib.util.spec_from_file_location` loader (`python -B -c ... -- <abs-paths>`, registering unique `sr_probe_<i>` module names in `sys.modules`, `shell: false`, zero `__pycache__`) when running `.py` probes without `pytest` or when `verification.testCommand` prefers `unittest`, supporting valid `.py` probe filenames containing dots or hyphens and returning exit code `5` on 0 discovered tests and `2` on syntax/load errors. Static probe tag audits SHALL tokenize identifier words across snake_case and CamelCase so `test_Invariant_*`, `TestInvariant*`, and declared `test_s1_*` match while still failing closed (`PROBE_TAG_UNSPECIFIED`) on `invariants`, `InvariantX`, untagged cases, or undeclared `[S99]` tags. CLI probe guidance SHALL emit language-appropriate probe filenames via `probeFileHint`. For multi-slice worktree execution, `recordRedReceipt` SHALL identify registered slice worktrees by comparing the canonical `realpathSync.native` of the current linked worktree top-level against `worktreeSlices[*].worktree` in the primary worktree's `.specrule.yaml` (blocking both named slice branches and detached HEAD inside slice worktrees, including monorepo subdirectories, while never blocking the primary worktree or ordinary developer git worktrees). Command trust keys in `normalizeRepoKey` SHALL canonicalize paths via `fs.realpathSync.native` (lowercasing on `win32` only) so case-insensitive macOS APFS volumes align to true on-disk casing without ever collapsing distinct repositories on case-sensitive volumes.

#### Scenario [H1]: `recordRedReceipt` 通过主工作树 `worktreeSlices` realpath 精确拦阻切片工作树（含 detached HEAD 与 Monorepo 子目录），同时对主工作树和普通开发者工作树零误伤
- **GIVEN** 含已登记切片工作树（`worktree create <id> --slice mod-a`）、切片内 `git checkout --detach` 状态、普通开发者 linked worktree（`feature/dev`）以及主仓库的 Git 仓库
- **WHEN** 分别在切片分支、切片 detached HEAD、普通开发者 worktree 与主仓库调用 `specrule verify <id> --red`
- **THEN** 切片分支与切片 detached HEAD 均 fail-closed 抛出 `RED_RECEIPT_INVALID` 指回主分支；普通开发者 worktree 与主仓库（含任意分支名）均正常允许录制 RED

#### Scenario [H2]: `normalizeRepoKey` 使用 `fs.realpathSync.native` 对齐大小写不敏感卷与符号链接路径，且在大小写敏感卷上严格隔离不同仓库信任键
- **GIVEN** 含混合大小写目录（`MixedCaseRepo`）及其符号链接的仓库，在大小写不敏感卷上以不同大小写访问、在大小写敏感卷上并存大小写不同同名目录
- **WHEN** 调用 `normalizeRepoKey`、`trustVerificationCommands` 与 `isCommandSetTrusted`
- **THEN** 内部调用 `fs.realpathSync.native`；符号链接与真实路径归一为同一信任键；大小写不敏感卷上不同大小写访问命中同一磁盘规范键（非 `win32` 不盲目全小写）；大小写敏感卷上两目录信任键严格分离不碰撞

### Requirement: 探针执行信任边界与升级防覆盖
`src/commands/probe.ts` 与 `src/core/probe-runner.ts` SHALL 阻止任意 `--cmd` 绕过原生探针运行器或机器信任门禁，校验 `.probes/` 文件真实落于目录内且回执双边一致，并在 `--promote` 时以原子预检防止覆盖已有用户测试文件或发生符号链接越界。

#### Scenario [S1]: 原生语言禁用临时 --cmd 且编译型 --cmd 受非 TTY 信任锁约束
- **GIVEN** 一个存在失败探针用例的 JS/TS 或 Python 变更，以及一个配置了编译型探针的变更
- **WHEN** 在非交互终端下执行 `specrule probe <id> --cmd 'node -e "process.exit(0)"'`（无论是否附带 `--trust`），或删除 `.probes/receipt.json` 后提交 STRICT 审查
- **THEN** 原生语言直接返回非零并报 `PROBE_INVALID`；未预先受信任的编译型 `--cmd` 返回退出码 3 并报 `VERIFY_COMMANDS_UNTRUSTED`；缺失或篡改 `.probes/receipt.json` 时审查报 `PROBE_EVIDENCE_REQUIRED`

#### Scenario [S6]: probe --promote 拒绝覆盖不同内容的用户测试并拦截符号链接与冲突
- **GIVEN** 目标目录 `tests/` 下已存在不同内容的同名文件、大小写冲突文件或符号链接
- **WHEN** 执行 `specrule probe <id> --promote`
- **THEN** 预检阶段全部 fail-closed 抛出 `PROBE_INVALID` 且零部分写入、保留用户原始文件分毫不损；若目标普通文件内容完全一致则幂等成功

### Requirement: Multi-Language Assertion Counting, Pure-Java Probe Detection & Safe Java main() Extension
Assertion counting and test conservation MUST strip comments and string literals (including Rust raw strings and Java text blocks), never count `.expect(...)` method calls as assertions, recognize standard static-imported Java/JUnit assertions, allow strictly trailing calls to newly added safe `test_*` methods in Java `main()`, and detect pure-Java repos without Maven/Gradle manifests.

#### Scenario [S3]: Rust .expect() not overcounted, string-literal fake assertions ignored, and Java static assertions & pure-Java probe detection work
- **WHEN** counting assertions in Rust tests with `.expect(...)`, fake assertions inside string literals (`"assertEquals(1,1)"` / `r#"assert_eq!(1,1)"#` / `"""assertTrue(true)"""`), or Java tests calling `assertEquals(...)` / `assertThrowsIllegalArg(...)`, and probing a pure `javac` repo without `pom.xml`/`build.gradle`
- **THEN** `.expect(...)` and string-literal fakes MUST contribute 0 assertions, Java static assertions MUST be counted accurately, `detectProjectProbeLang` MUST return `'java'`, and `probeFileHint('java')` MUST return `.probes/SrProbeAdversarialTest.java`.

#### Scenario [S4]: Java main() allows only safe trailing calls to new test_* methods while rejecting tampering
- **WHEN** a pure Java test file appends a new `static void test_extra()` method and a single trailing `test_extra();` call at the end of `main(String[] args)`
- **THEN** RED→GREEN conservation MUST pass; however deleting/reordering existing `main()` calls, inserting `if (false)`/`return`/`System.exit` in `main()` or in the new test method MUST fail with `RED_RECEIPT_INVALID`.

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

### Requirement: 纯 JDK Java `throw new AssertionError(` 同源断言计数
`red-receipt.ts` 与 `change-manager.ts` MUST 共用同一套经过注释/字符串/Java 文本块脱敏的断言识别逻辑，支持纯 JDK `throw new AssertionError(` 且拒绝空壳自定义短别名。

#### Scenario: [S5] 纯 JDK AssertionError 计数一致且注释/文本块/短别名不误计
- **GIVEN** 无 JUnit 依赖的 Java 测试包含单行 `if`、多行 `if` 或 `try/catch` 内的 `throw new AssertionError(...)` 与 `throw new java.lang.AssertionError(...)`，同时包含注释、`"""..."""` 文本块内的伪断言及自定义短别名 `assertEq`/`assertRejects`
- **WHEN** 调用 `countAssertionsInTestContent`、`extractAssertionTokens` 或 `verify --red`
- **THEN** 仅真实代码中的 `throw new (java.lang.)?AssertionError(` 与标准断言被计入，`change-manager` 与 `red-receipt` 计数完全一致，伪断言与短别名计数为 0

### Requirement: 多语言盲探针隔离与可发现晋升命名
`specrule probe` 在静态审计阶段 MUST 按语言词法去注释并归一路径后，严格拦截引用 `tests/` 测试辅助代码的多语言导入（包括 Python `from/import tests`、`from .tests`、`importlib.import_module`、`__import__`、`runpy`、`sys.path` 指向 `tests`、JS/TS `from`/`require`/`require.resolve`/动态 `import()`/`vi.mock`/`jest.mock`、Go `.../tests` 与 C/C++ `#include "...tests/..."`），且 `probeReferencesProdCode()` MUST 不得因跨行正则将 Python `import unittest\nfrom ...` 误判为引用生产代码；`specrule probe --promote` MUST 按目标语言测试发现规范生成可被默认测试发现器执行的合法文件名（Python 为 `test_probe_<snake_id>_<snake_suffix>.py`，Rust 为合法下划线标识符，Go 保持 `_test.go`，JS/TS 保持 `probe-<id>-*.test.*` 向后兼容）。

#### Scenario: [S1] 多语言 tests 导入阻断与跨行穿透修复
- **WHEN** Python 探针仅包含 `import unittest\nfrom tests.test_token_guard import TestTokenSmoke`、`import tests.helper`、`importlib.import_module("tests.foo")`、`sys.path.insert(0, "tests")`，或仅包含 `import unittest\nfrom math import floor`（无任何生产代码导入），或 JS/TS 探针通过动态 `import('../tests/helper.js')`、`require.resolve('src/../tests/x')` 导入测试目录
- **THEN** `specrule probe` MUST 以 `PROBE_INVALID` 拒绝执行；而合法多行 JS/TS `import {\n  fn\n} from '../../../../src/mod.js'` 与 Python 合法生产模块导入 MUST 正常通过静态审计

#### Scenario: [S2] 多语言 probe --promote 可发现规范命名
- **WHEN** 对 `.probes/__sr_probe_token.py`（或 `.probes/test_sr_probe_token.py`）、Rust `.probes/__sr_probe_gate.rs`、Go `.probes/sr_probe_gate_test.go` 与 TS `.probes/__sr_probe_auth.test.ts` 执行 `specrule probe <id> --promote`
- **THEN** Python 晋升为合法模块名且匹配 `unittest discover -p "test_*.py"` 与 `pytest` 的 `tests/test_probe_<snake_id>_<snake_suffix>.py`（无连字符、不叠前缀、不静默覆写既有不同内容文件），Rust 晋升为下划线合法标识符 `.rs`，Go 保持 `_test.go`，TS 保持 `tests/probe-<id>-auth.test.ts` 向后兼容

### Requirement: STRICT 盲探针一次命中精准契约提示
当 `specrule finish` 命中 `STRICT` 阻断并输出 `PROBE_EVIDENCE_REQUIRED` 时，提示文案与 JSON `next` MUST 精确列出本次变更的推荐 `.probes/` 目标文件名（匹配项目 JS/ESM/TS/Python/Go/Rust 后缀）、变更生产文件相对导入路径、规格中提取的 `[S1]`/`[S2]` 场景标签要求以及 `2-4 cases / <=12 assertions / <=150 code lines / NEVER import tests/` 约束，且不得泄露测试代码或实现细节。

#### Scenario [S2]: STRICT 门禁输出精确盲探针契约信息
- **GIVEN** `STRICT` 变更修改 `src/auth/file-guard.mjs` 且规格包含 `[S1]`、`[S2]`
- **WHEN** 未跑盲探针直接执行 `specrule finish <id>`（文本与 `--json` 模式）
- **THEN** 退出码为 `2` 且提示包含 `.probes/` 精确路径、`../../../../src/auth/file-guard.mjs` 相对导入提示、`[S1]`/`[S2]` 标签要求与禁导 `tests/` 规则

### Requirement: Deterministic CI Concurrency, Go Live Verification, C# Single-Project Native Auto-Probe, Upgrade Compatibility, and Honest GUI IDE Verification Protocol
SpecRule SHALL guard `.github/workflows/ci.yml` against macOS ARM64 queue starvation via PR-scoped `concurrency` and a 5-job matrix (`exclude: macos-latest + Node 20`), verify real `go test` RED-to-GREEN closures on 3-OS CI, support zero-config `native` C# blind probes exclusively for unambiguous single SDK-style test `.csproj` repositories (`shell: false`, anti-`partial`/anti-collision class filtering, and zero-test false-green rejection), preserve `v0.7`/`v0.8 → v0.9` upgrade compatibility via regression tests, and enforce a two-level GUI IDE verification protocol keeping `trae`/`cursor`/`windsurf` honestly `community` until real GUI session loading evidence is recorded while documenting why C/C++ stays `manual-cmd`.

#### Scenario [S1]: `.github/workflows/ci.yml` 具备仅限 PR 取消的并发锁与 5-job 跨平台矩阵
- **GIVEN** 仓库的 `.github/workflows/ci.yml`
- **WHEN** 检查并发配置与 `strategy.matrix`
- **THEN** 顶层声明 `concurrency`（`cancel-in-progress` 仅在 `pull_request` 生效，绝不取消 `main` 推送），显式排除 `macos-latest` + Node 20（保留 Ubuntu 20/22、Windows 20/22、macOS 22），且不引用已退役的 `macos-13`

#### Scenario [S2]: `go test` 纳入 3-OS 真构建 RED→GREEN 闭环测试且诚实同步验证矩阵
- **GIVEN** `tests/v090-compiled-live-red.test.ts` 与 `docs/verification/adapter-verification-v090.md`
- **WHEN** 在装有 `go` 工具链的 3-OS CI 环境运行真实 Go 套件（缺工具链时显式 `skipIf`）
- **THEN** 无需 `--trust` 即可完成受信任 `go test -run` RED→GREEN 与原生 Go 盲探针闭环并清理临时文件，验证矩阵诚实标注 Go 与 C# 能力并解释 C/C++ 维持 `manual-cmd`

#### Scenario [S3]: C# 单测试 `.csproj` 零配置 `native` 盲探针安全闭环，且对歧义/劫持/空跑严格 fail-closed
- **GIVEN** 包含唯一 SDK-style 测试 `.csproj` 的 C# 仓库（正向）与含多测试 `.csproj`、禁用默认编译项、`partial class` 或类名碰撞/后缀劫持的仓库（负向）
- **WHEN** 执行 `getLanguageDriverById('csharp')`、`detectProbeRunnerCommand`、`probeReferencesProdCode` 与 `buildStrictProbeActionGuidance`
- **THEN** `csharp` 声明 `autoProbe: 'native'`（`java`/`kotlin`/`cpp` 保持 `manual-cmd`）；唯一测试 `.csproj` 自动安全挂载并生成 `shell: false` 的 `dotnet test <proj> --nologo --filter` 计划（支持同命名空间生产类型引用与 C# 探针指引）；多测试 `.csproj`、非 SDK 项目、`partial class` 与已有类名碰撞/后缀劫持均严格报错拒绝，且 0 测试通过输出不得判定为 PASS

#### Scenario [S4]: `v0.7`/`v0.8` 历史仓库升级到 `v0.9` 后 `update`/`doctor`/`validate`/`context` 平滑兼容且损坏配置 fail-closed
- **GIVEN** 缺少新可选字段的旧版 `specrule/config.yaml`、旧 `Write|Edit` Claude Hook、含用户自定义文本的 `AGENTS.md`/`CLAUDE.md` 与旧版活规范护栏
- **WHEN** 执行 `specrule update`、`specrule doctor --json`、`specrule validate --all` 与 `specrule context --json`（以及传入语法损坏配置负向用例）
- **THEN** 正常老仓无缝升级、自动补全 Claude `PreToolUse` matcher、保留全部用户自定义文本与旧护栏且全检通过；语法损坏配置严格 fail-closed 报错且不破坏既有文件

#### Scenario [S5]: GUI IDE 两级防注水验证协议落地且 `Trae CN` 摸底记录诚实保持 `community`
- **GIVEN** `docs/verification/gui-ide-verification-protocol.md`、`docs/verification/adapter-verification-v090.md`、`src/adapters/registry.ts` 与中英文 `README`
- **WHEN** 校验 GUI IDE 转正门槛、本机 `Trae CN` Level-1 摸底证据及适配器成熟度标签
- **THEN** 协议明确要求 Level-1 文件系统校验 + Level-2 真实 GUI 会话加载证据方可转正；`trae`/`cursor`/`windsurf` 保持 `maturity: 'community'`；中英文 `README` 同步 `v0.9.x` 套件数、C# 单项目自动探针与 C/C++ `manual-cmd` 原因说明

### Requirement: Permanent 0.n.x Milestone Compatibility Policy, Out-of-Repo JVM Shell-False Launcher, Maven Single-Module Native Auto-Probe, and Live 3-OS JVM CI
SpecRule SHALL formalize its permanent `0.n.x` rolling-milestone compatibility policy across bilingual docs and `SECURITY.md` (committing additive stability for CLI commands, exit codes, and `specrule/` on-disk formats while marking internal `src/` layouts non-public and removing pre-`1.0` promises), resolve Maven and Gradle strictly outside the repository via a `shell: false` direct `java.exe` launcher on Windows (`plexus-classworlds` / `gradle-launcher`, stripping `JAVA_TOOL_OPTIONS`/`_JAVA_OPTIONS`/`JDK_JAVA_OPTIONS`/`MAVEN_OPTS`/`GRADLE_OPTS`, ignoring `.mvn/jvm.config`, and verifying `realpathSync.native` containment), support zero-config `native` Maven blind probes exclusively for unambiguous single-module root `pom.xml` repositories (stack-aware Java/Kotlin lexical masking, Java ASCII `\uXXXX` rejection, repo-wide class collision blocking, and anchored Surefire zero-test rejection), and verify real Maven/Gradle RED-to-GREEN + offline execution in 3-OS CI with `~/.m2` and `~/.gradle` caching.

#### Scenario [S1]: 永久 `0.n.x` 持续里程碑契约落地并清除全部 `1.0 前`/`pre-1.0` 误导表述
- **GIVEN** `README.md`、`README_en.md` 与 `SECURITY.md`
- **WHEN** 检查版本策略与兼容性声明
- **THEN** 全文不再出现 `1.0 前` 或 `pre-1.0` 承诺，明确声明永久 `0.n.x` 持续里程碑模式，清晰区分稳定公开契约（CLI/退出码/`specrule/` 磁盘格式/Hook 协议）与非公开内部 `src/` 模块边界

#### Scenario [S2]: 仓外 `java.exe` JVM 安全启动器跨平台保持 `shell: false` 并剥离高危环境变量
- **GIVEN** 系统安装目录（仓外非软链）与仓内伪装目录、软链逃逸 JAR、多 JAR 歧义及带 `JAVA_TOOL_OPTIONS`/`_JAVA_OPTIONS`/`MAVEN_OPTS`/`GRADLE_OPTS` 的宿主环境
- **WHEN** 解析 Maven / Gradle 启动器与受信任 RED 特化命令
- **THEN** 合法仓外安装根枚举唯一 `plexus-classworlds-*.jar` / `gradle-launcher-*.jar` 并通过仓外 `java.exe` 以 `shell: false` 启动、剥离全部高危 JVM 环境变量且强制英文输出；仓内路径、软链逃逸或非唯一 JAR 严格 fail-closed 返回 `null`

#### Scenario [S3]: Maven 单模块 `native` 自动盲探针与 Java/Kotlin 栈式词法安全闭环
- **GIVEN** 单模块根 `pom.xml` 仓库（正向）与多模块 `<modules>`、`<packaging>pom</packaging>`、`<skipTests>true</skipTests>`、`.mvn/extensions.xml`、Java ASCII `\u002a` 逃逸、文本块 `"""..."""` 伪造导入及全仓类名碰撞（负向）
- **WHEN** 执行 `getLanguageDriverById('java')`、`detectProbeRunnerCommand`、`probeReferencesProdCode` 与 `buildStrictProbeActionGuidance`
- **THEN** `java` 声明 `autoProbe: 'native'`（`kotlin`/`cpp` 暂保持 `manual-cmd`），Java 文本块不再伪造生产导入，单模块 Maven 探针给出精确类名指引并在无 `mvn` 时仍先校验 ASCII `\u` 逃逸与全仓类名碰撞（报 `PROBE_INVALID`）；多模块/POM 打包/跳过测试/`.mvn` 扩展严格 fail-closed（`PROBE_RUNNER_REQUIRED`），且 Surefire 0-测试/纯跳过/stdout 伪造输出均被判定为失败

#### Scenario [S4]: 3-OS CI 接入 `~/.m2` 与 `~/.gradle` 缓存及真实 Maven/Gradle 离线实机测试
- **GIVEN** `.github/workflows/ci.yml`、`.github/workflows/release.yml` 与 `tests/v0100-jvm-live.test.ts`
- **WHEN** 检查 CI 缓存配置与真实 JVM 端到端测试套件
- **THEN** `ci.yml` 与 `release.yml` 均配置 `actions/cache@v4` 缓存 `~/.m2/repository` 与 `~/.gradle/caches`，`tests/v0100-jvm-live.test.ts` 覆盖真实 `mvn test -Dtest=` RED→GREEN、`-o` 离线复跑、Maven 单模块 `native` 盲探针及 `gradle test --tests` RED→GREEN + `--offline --no-daemon`（本地缺工具链时显式 `skipIf`）

### Requirement: 单模块 Gradle Java/Kotlin `native` 自动盲探针与新鲜 JUnit XML 校验
- `LanguageDriver` 中 `kotlin.autoProbe` 必须升级为 `'native'`（7 语言 `native` + C/C++ 永久 `manual-cmd`），且仅对无歧义单模块根 `build.gradle` / `build.gradle.kts` 仓库启用 `shell: false` 零配置 Gradle 自动盲探针（通过仓外 `resolveSystemJvmToolOutsideRepo('gradle', projectRoot)` + `buildJvmEnvStripOverlay()` + `--no-daemon --rerun-tasks --console=plain` 执行，绝不执行 `./gradlew`）。
- 必须在遇到混合 `pom.xml`+`build.gradle*`、双根构建脚本、多子项目 `settings.gradle(.kts)`（含 `include`/`includeFlat`/`includeBuild`）、嵌套子 `build.gradle*`、`buildSrc/`、`init.gradle*`、`gradle.properties` 危险 `-javaagent:` 选项、自定义 `sourceSets` 测试目录或测试禁用配置（`enabled = false` / `onlyIf { false }` / `ignoreFailures = true` / `junitXml.required = false`）时 fail-closed 回退 `manual-cmd`。
- 执行前必须安全清理目标探针类的旧 `build/test-results/test/TEST-<exactFqn>.xml`（先做全仓类名防撞校验与 symlink/越界校验），执行后必须验证 `BUILD SUCCESSFUL`（拒绝 `NO-SOURCE`/`SKIPPED`/`UP-TO-DATE`/`FROM-CACHE`）以及每个探针类均生成全新非 symlink 的 `TEST-<exactFqn>.xml` 且 `name === exactFqn`、`failures === 0`、`errors === 0`、`tests - skipped >= 1`，规避 macOS/Linux 1 秒 `mtime` 粒度与预埋 XML 伪造。

#### Scenario: [S1] 单模块 Gradle 原生盲探针发现、新鲜 XML 校验与多模块/伪造 fail-closed
- GIVEN 单模块根 `build.gradle(.kts)` 仓库与合法 Java/Kotlin 探针，以及多项目 `include(":sub")`、嵌套子构建脚本、预埋旧 XML 或 `NO-SOURCE`/`UP-TO-DATE` 输出
- WHEN 执行 Gradle 项目发现、原生探针计划生成及 `verifyGradleProbeXmlResults` 校验
- THEN 合法单模块生成 `shell: false` 原生计划并校验全新 `TEST-<exactFqn>.xml` 至少 1 个非跳过通过用例；多模块/伪造/0 测试/静默 `-q` 一律 fail-closed 拦截

#### Scenario: [S2] 人工 60 秒 GUI IDE Level-2 沙盒脚本与适配器诚实分级
- GIVEN 开发者执行 `scripts/prepare-ide-level2-sandbox.mjs --tool trae` 及 `--verify <sandboxDir>`
- WHEN 创建隔离临时 Git 仓库、初始化适配器并核验 SHA-256 清单
- THEN 生成包含 3 条实操提示词的 `LEVEL2_CHECKLIST.md` 与 `sandbox-manifest.json`，完整保留用户自定义规则文件，且 `src/adapters/registry.ts` 中 `trae`/`cursor`/`windsurf` 保持 `community` 不伪造升级

#### Scenario: [S3] `v0.10.0` 发版元数据、7+1 语言矩阵与永久 `0.n.x` 文档一致性
- GIVEN `package.json`、`.claude-plugin/plugin.json`、`.claude-plugin/marketplace.json`、`SECURITY.md`、`CHANGELOG.md`、`ARCHITECTURE.md`、`README.md`、`README_en.md` 与 `docs/verification/adapter-verification-v090.md`
- WHEN 核验版本号与多语言/适配器文档契约
- THEN 版本一致锁定为 `0.10.0` / `0.10.x`，准确记录 7 语言 `native` 自动盲探针 + C/C++ 永久 `manual-cmd` 与 5 核心 + 19 社区适配器，且全仓库不含 `1.0 前` / `pre-1.0` 承诺

#### Scenario: [S4] 3-OS CI Gradle 离线零配置盲探针与 Kotlin `.kt` 探针提示/晋升闭环
- GIVEN `tests/v0100-jvm-live.test.ts`、`src/core/probe-runner/probe-hint.ts` 与 `src/core/probe-runner/orchestrator.ts`
- WHEN 在单模块 Gradle 仓库执行 `--promote`、生成 Kotlin 探针行动指南及 3-OS 离线 Gradle 盲探针回归
- THEN Kotlin `.kt` 生成 `SrProbeAdversarialTest.kt` 行动指南，Gradle Java/Kotlin `--promote` 落入 `src/test/{java|kotlin}/<pkg>/` 且保留公开 Java 类名，3-OS 实时 Gradle 测试覆盖零配置盲探针与临时挂载清理

### Requirement: 全仓统一 STRICT 探针新鲜度校验、收尾导流与 Cargo 虚拟 Workspace 只读建议器
引擎 MUST 抽离单一共享探针新鲜度校验 `evaluateFreshProbeReceipt` 供 `phase-brief`、`review-record`、`archive-sync` 与 `finish` 一致复用，严格维持全树 `codeFingerprint` 不可削弱；`specrule probe` 通过后 MUST 输出 `Next: specrule finish <id>` 及全树指纹变动提醒；`phase-brief` 在 `review` 阶段 MUST 对 `light`/`standard` 及已通过新鲜探针的 `strict` 直接推荐 `specrule finish <id>`；`multimodule-advisor.ts` MUST 新增只读 `cargo-virtual-workspace` 探测（单层 `dir/*` 安全展开、排除 `exclude`/软链/越界/非 `[package]` 成员、封顶 8 候选）。

#### Scenario [C7]: 统一探针新鲜度校验驱动 `probe` PASS `Next` 与 `phase-brief` 精准导流且严守全树指纹
- **GIVEN** `strict` 变更在盲探针通过前后、以及探针通过后修改任一文件（含仅补单测）使 `codeFingerprint` 漂移的场景
- **WHEN** 运行 `specrule probe`、`buildPhaseBrief` 与 `evaluateFreshProbeReceipt`
- **THEN** 探针新鲜通过时 `probe` 打印 `Next: specrule finish <id>`（附改文件将刷新指纹提醒）且 `phase-brief` 推荐 `specrule finish <id>`；一旦修改代码或单测致指纹漂移，统一校验 fail-closed 返回非新鲜状态、`phase-brief` 回退推荐盲探针并在报错中给出先补测再 `probe` 提示

#### Scenario [C8]: Rust 虚拟 `[workspace]` 生成安全只读 `manual-cmd` YAML 候选并拒绝软链/越界/单包误报
- **GIVEN** 含 `[workspace] members = ["crates/*"]` 与 `exclude` 的虚拟 Workspace（含合法 `[package]` 成员、无 `[package]` 杂目录、软链成员及 `../outside` 越界项），以及含根 `[package]` 的普通 Rust 单包仓库
- **WHEN** 调用 `detectMultiModuleManualProbeAdvice(projectRoot)`
- **THEN** 虚拟 Workspace 返回 `kind: "cargo-virtual-workspace"` 及仅含合法仓内 `[package]` 成员的 `probeTargetDir` + `cargo test -p <pkg> --tests` 候选片段（过滤 `exclude`/软链/越界/非包目录且零写入 `config.yaml`）；含根 `[package]` 的普通 Rust 仓库不触发误报

### Requirement: Rust Virtual Workspace Glob Resolution for RED and Native Probes
`resolveCargoWorkspacePackageDir`、`synthesizeBareTestFileRedTokens`、`probeReferencesProdCode` 与 `detectProbeRunnerCommand` MUST 共享注释/多行字符串感知且防软链逃逸的 Cargo `[workspace]` 成员解析器（支持单层 `dir/*` 通配、尊重 `exclude` 排除列表并读取真实 `[package] name` 与 `[lib] name`），从而支持目录名与包名不一致的受信任 RED 特化、内联限定 crate 路径识别及工作区成员原生盲探针执行。

#### Scenario [S1]: Resolve glob workspace member package name for trusted RED and bare test file synthesis
- **GIVEN** Rust 虚拟工作区声明 `members = ["crates/*"]`、`exclude = ["crates/bench-*"]` 及多行 `"""[package]..."""` 干扰块，其中 `crates/core/Cargo.toml` 声明 `name = "w1-core"`
- **WHEN** 在已信任 `cargo test` 后执行 `cargo test -p w1-core --test core_tests` 或展开裸文件 `crates/core/tests/core_tests.rs`
- **THEN** 免 `--trust` 成功识别 `crates/core` 对应包 `w1-core`，且 `exclude` 排除的 `w1-bench-skip` 与仓外软链成员一律被拒绝

#### Scenario [S2]: Recognize declared Rust crate qualified paths and natively execute workspace-member probes
- **GIVEN** Rust 工作区盲探针文件顶部声明 `// specrule-probe-dir: crates/core/tests` 并直接调用 `w1_core::auth::check(...)`（未写顶层 `use`）
- **WHEN** 执行静态生产代码审计与 `specrule probe`
- **THEN** 识别 `w1_core` 为已声明工作区 crate（拒绝未声明假 crate `fake_crate::run()`），并原生挂载执行 `cargo test -p w1-core --test <stem>`（`shell: false`）后自动清理临时探针文件

### Requirement: Precision Filtering in Living-Spec Radar Matching
`querySpecContext` MUST 过滤高频通用架构文件名/目录停用词（如 `service`、`controller`、`handler`、`model`、`helper`、`domain`、`module` 等）并防止带共享前缀的兄弟复合能力域（如 `domain-01` vs `domain-07`、`auth-session` vs `auth-oauth`）发生串味误命中。

#### Scenario [S3]: Isolate exact domain capability without 12-way false-positive fan-out on generic filenames
- **GIVEN** 仓库包含 12 个活规范能力域 `domain-01`..`domain-12`（各自关联 `src/domain-XX/service.mjs`）以及 `auth-session` 与 `auth-oauth`
- **WHEN** 查询 `src/domain-07/service.mjs` 或 `src/auth-oauth/handler.ts`
- **THEN** 分别仅命中 `domain-07` 与 `auth-oauth`（绝不因 `domain`/`service`/`auth`/`handler` 泛词误拉入其他兄弟能力域），而精确能力匹配（如 `packages/billing/calc.ts` → `billing`、`src/auth/login.ts` → `auth-session`）保持完整

### Requirement: Python Monorepo 与 `src/` 布局盲探针合法导入提示与安全 `PYTHONPATH`
`buildStrictProbeActionGuidance` 与 `detectProbeRunnerCommand` MUST 沿仓内非软链 `__init__.py` 解析真实 Python 包根与合法 `dottedModule`（剥离 `__init__.py`、绝不把带连字符的服务目录拼进 `from ... import`），并仅基于探针显式导入与变更目标将已验安全（非软链、严格在仓内、顶层无标准库撞名模块如 `json.py`/`unittest.py`）的包根注入 `PYTHONPATH`。

#### Scenario [S1]: Python Monorepo 探针生成合法导入提示、自动解析 `PYTHONPATH` 并阻断标准库遮蔽
- **GIVEN** `services/recon-api/recon_api/journal.py`、`src/my_pkg/__init__.py` 与含 `json.py` 的碰撞目录
- **WHEN** 生成 `STRICT` 探针提示并脱离外部 `PYTHONPATH` 运行原生 Python `unittest` 盲探针
- **THEN** 提示输出 `from recon_api.journal import ...` 与 `from my_pkg import ...`（无连字符语法错），原生探针自动注入安全包根后成功通过，且含标准库撞名或软链的目录绝不注入 `PYTHONPATH`

### Requirement: Python GREEN 新增测试块的良性非跳过装饰器 RED 守恒
`computeOutsideSkeleton` 在开启 `ignoreNewSafeImports` 时 MUST 仅对 GREEN 阶段**新增**的 Python 测试函数（不在 `redBlockIds` 中）安全吸收紧邻同缩进、白名单前缀（`@patch`/`@unittest.mock.patch`/`@pytest.mark.parametrize`/`@parameterized`）且未剥离全文本不含 `skip`/`xfail`/`lambda`/`eval`/`exec`/`builtins`/`sys.`/`os.`/`subprocess` 等危险项的装饰器；已有 RED 测试块的任何装饰器变动 MUST 继续 100% 阻断。

#### Scenario [S2]: 新增 `@patch` 测试块通过守恒，危险装饰器与已有 RED 块装饰器改动全量拦截
- **GIVEN** 已记录 RED 收据的 Python `unittest.TestCase` 文件
- **WHEN** GREEN 阶段分别追加合法单行/多行 `@patch(...)` 新测试、带 `@patch("builtins.eval")` / `@patch("x", new=eval("1"))` / `@patch("x", new=lambda: 1)` / `@unittest.skip` 的新测试，或给已有 RED 测试加装饰器
- **THEN** 仅合法 `@patch`/`@parametrize` 新测试返回 `valid: true`，其余全部 fail-closed 返回 `valid: false`

### Requirement: Python `unittest discover -s/-t/-p` 安全 RED 特化与测试发现对齐
`specializeUnittestRed` 与 `extractExplicitTestFilesFromCommand` MUST 安全放行首位 `discover` 子命令（仅限 `-s`/`-t`/`-p`/`-v`/`--verbose`/`-f`/`--failfast`），逐段校验 `-s`/`-t` 非软链且在仓内、`-t` 为 `-s` 祖先或相等、`-p` 为单星号测试文件名模式且命中 >=1 仓内非软链测试文件。

#### Scenario [S3]: 合法 `unittest discover -s/-t/-p` 免审特化并同步发现测试，越界/软链/空匹配全量拒绝
- **GIVEN** 受信基准命令为 `python -m unittest discover ...` 的 Python Monorepo
- **WHEN** 分别传入合法 `discover -s services/recon-api/tests -t services/recon-api -p "test_*.py" -v` 与越界 `-s`、非祖先 `-t`、宽通配 `-p "*.py"`、混用位置参数、`-k` 或空目录
- **THEN** 合法命令特化成功并精确发现匹配测试文件，所有非法变体均被拒绝

### Requirement: 企业多模块交互式探针配置向导与注释保活写入
`specrule doctor` MUST 支持 `--setup-probe` 与 `--module <label>` 选项（不新增第 27 个顶层子命令），并在独立模块 `src/commands/doctor-probe-setup.ts` / `doctor-probe-setup-yaml.ts` 中基于 `detectMultiModuleManualProbeAdvice` 提供安全的多模块/编译型手动探针配置闭环：
- 使用 `YAML.parseDocument` + `writeFileAtomically` 更新 `specrule/config.yaml` 中的 `verification.probeTargetDir` 与 `verification.probeCommand`，完整保留文件内既有注释与无关字段，写入前校验 `assertSafeProjectPath`、合法配置与非别名/非锚点 `verification` 映射，损坏 YAML 或符号链接一律 fail-closed。
- `--module <label>` 仅接受与候选 `label` 精确匹配的非交互写入且绝不自动授信；无 `--module` 且非交互/`--json`/`--yes` 时绝不猜测模块或改写 `config.yaml`，仅返回候选清单与 `--module` 指引。
- 交互式 TTY（含 `specrule init` 检测到未配置多模块时的复用）提供编号菜单（`0`/回车默认跳过，非法输入安全取消）、已配置覆盖确认 `[y/N]` 以及独立显式授信确认 `[y/N]`（默认 `N`，确认后通过 `trustAdditionalVerificationCommands` 合并进本机信任集而不覆盖既有受信任验证命令）。
- 默认 `specrule doctor` 与 `specrule init --yes` 保持只读/零静默猜选，仅输出 `specrule doctor --setup-probe` 可执行指引。

#### Scenario [S1]: `--setup-probe --module <label>` 跨生态注释保活写入、不自动授信且翻转 `doctor` 为绿灯
- **GIVEN** 含自定义 YAML 注释的多模块 Maven、Gradle、C# 多测试 `.sln`、Unity、CMake 或 Cargo 虚拟工作区仓库
- **WHEN** 执行 `specrule doctor --setup-probe --module <label>`（含 `--json`）
- **THEN** 精确写入对应候选的 `verification.probeTargetDir` 与 `verification.probeCommand`，原有注释与配置键完整保留，绝不写入机器信任库且输出显式 `--trust` 指引，随后 `specrule doctor --json` 的多模块检查项由 `warn` 变为 `ok`

#### Scenario [S2]: 非交互零篡改与非法选项、损坏 YAML、别名锚点及软链逃逸 fail-closed
- **GIVEN** 多模块仓库在非 TTY/`--json` 下不带 `--module` 运行 `--setup-probe`，或分别传入未配对 `--module`、`--setup-probe --fix`、未知 `--module`、损坏 YAML、带锚点/别名的 `verification`、缺失配置或软链 `specrule/config.yaml`
- **WHEN** 执行 `specrule doctor --setup-probe` 或 `applyMultiModuleProbeToConfigYaml`
- **THEN** 非 TTY 无 `--module` 返回结构化候选且零写入 `config.yaml`；所有非法选项、未知模块、损坏/锚点 YAML 与软链路径均 fail-closed 报错拒绝且保持原文件零改动

#### Scenario [S3]: 交互式 TTY 菜单、取消、覆盖保护、显式 `[y/N]` 增量授信与 `init` 复用
- **GIVEN** 注入确定性交互回调的 TTY 会话（覆盖 `runProbeSetupWizard` 与 `runInitCommand`）及隔离本机信任库（含已授信 `testCommand`）
- **WHEN** 用户分别输入回车/`0`/非法选项、选择模块后对授信回车/`n`、选择模块后对授信输入 `y`、在已配置仓库拒绝/确认覆盖，或在多模块仓库重跑 `init`
- **THEN** 取消或非法输入零写入；拒信仅写配置不写信任库；确认 `y` 通过 `trustAdditionalVerificationCommands` 追加 `probeCommand` 且保留既有受信任命令；已有配置受覆盖确认保护且 `init` 重跑保留既有探针字段

#### Scenario [S4]: 默认 `doctor` 只读、`init --yes` 不自动猜选且 CLI 严格保持 26 个子命令
- **GIVEN** 多模块仓库与 `src/cli.ts`
- **WHEN** 执行默认 `specrule doctor`、`specrule init --yes` 与 `formatMultiModuleAdviceBlock`
- **THEN** 默认 `doctor` 与 `init --yes` 绝不写入 `probeTargetDir`/`probeCommand`，输出包含 `specrule doctor --setup-probe` 指引，且 `src/cli.ts` 保持严格 26 个顶层子命令

### Requirement: 多模块探针精准执行校验与跨生态模块错配拦截
系统 MUST 在多模块/多 crate 工作区中防止探针门禁出现跨模块假绿与零测试伪通过：
1. 在 `src/core/probe-runner/rust-probe.ts` 中，当**不是**显式 CLI `--cmd`（`runnerKind !== 'custom'`）且 `stems.length > 0` 并能确定原生目标（`mountedInRootTests` 或 `workspaceMemberConsistent && workspaceMemberPkg`）时，优先使用原生 `shell: false` 精准命令（`cargo test --test <stem>` 或 `cargo test -p <pkg> --test <stem>`），不被 `config.yaml` 中单模块 `verification.probeCommand` 覆盖；当 `config.yaml` 的 `probeCommand` 属于非 Rust 异构栈（如 `mvn`/`gradle`/`dotnet`/`ctest`）且无法定位原生目标时，不得将该异构命令喂给 `.rs` 探针。保留 `runnerKind === 'custom'`（CLI `--cmd`）既有用例兼容行为。
2. `ProbeRunnerPlan` MUST 增加 `rustExpectedStems?: string[]`（只要对原生 Cargo 或执行 `cargo test` 的配置/自定义命令挂载了 `.rs` 临时文件即填充 `stems`）；`orchestrator.ts` 在 `rustExpectedStems?.length > 0` 且 `runResult.exitCode === 0` 时调用 `verifyCargoProbeExecution(output, rustExpectedStems)` 分段解析每个 `Running tests[/\\]<stem>\.rs` 区块紧随其后的 `test result: ok. <N> passed; 0 failed`（`<N> >= 1`），严防同包或跨包其他测试文件（如 `smoke.rs`）的 `1 passed` 掩护 `<stem>.rs` 未执行或 `0 passed`；未命中或 `< 1` 时强制改写 `exitCode = 5` 并附 `PROBE_INVALID`。
3. 在 `src/core/probe-runner/runner-detect.ts`（或独立小函数）中，当探针显式声明 `// specrule-probe-dir: <dir>` 并走 `configured` 的 `probeCommand` 时，校验是否存在明显模块错配：Maven `-pl`/`--projects` 模块路径前缀、Gradle `:<mod>:test`（含多级 `:a:b:test`）子项目路径前缀、C# `dotnet test <path/to/Proj.csproj>` 项目目录前缀；错配时 fail-closed 抛 `PROBE_INVALID`。根级未限定子模块的命令（`mvn test`、`gradle test`、`dotnet test`）不得误报。
4. 在 `src/core/traceability/diff-audit.ts` 的 `extractExportedSymbols` 中补充识别 Rust `pub` 公开导出符号（`pub [async] [unsafe] [const] [extern "..."] fn`、`pub struct`/`enum`/`trait`/`type`/`const`/`static`），严格排除 `pub(crate)`/`pub(super)`/`pub(in ...)` 以及注释/字符串字面量内伪匹配。

#### Scenario [S1]: Cargo 虚拟工作区跨 crate 原生精准优先（覆盖单模块 config.yaml probeCommand）
- **GIVEN** 含多个 crate 的 Cargo 虚拟工作区，其中 `specrule/config.yaml` 配置了 `verification.probeCommand: "cargo test -p mod-a --tests"`，而探针位于 `crates/mod-b/tests`（首行 `// specrule-probe-dir: crates/mod-b/tests`）
- **WHEN** 生成执行计划并运行 `specrule probe <id>`
- **THEN** 自动忽略单模块 `config.yaml` 的 `probeCommand`，优先采用原生 `cargo test -p mod-b --test <stem>` 精准执行挂载探针，并设置 `rustExpectedStems` 校验通过

#### Scenario [S2]: Cargo 探针执行真实性校验拦截假绿与 0-test 探针
- **GIVEN** 运行 `cargo test` 的显式 `--cmd` 指向另一 crate（仅有 `smoke.rs` 通过），或挂载的 `<stem>.rs` 不含测试（`0 passed`）
- **WHEN** `orchestrator.ts` 执行探针并在 `exitCode === 0` 时调用 `verifyCargoProbeExecution`
- **THEN** 即使进程返回 `exitCode === 0` 也被强制改写为 `exitCode = 5` 且输出包含 `PROBE_INVALID`，拒绝签发 `PASS` 回执

#### Scenario [S3]: Maven / Gradle / C# 跨模块 `// specrule-probe-dir` 与 `configured` `probeCommand` 错配拦截
- **GIVEN** 探针显式声明 `// specrule-probe-dir: module-b/...`，而 `config.yaml` 的 `probeCommand` 限定在另一模块（如 `mvn -pl module-a test`、`gradle :module-a:test` 或 `dotnet test ModuleA/ModuleA.csproj`）
- **WHEN** 调用 `detectProbeRunnerCommand` 规划运行器
- **THEN** fail-closed 抛出 `PROBE_INVALID`；若 `probeCommand` 为根级未限定命令（`mvn test`、`gradle test`、`dotnet test`）或路径匹配目标模块则正常放行

#### Scenario [S4]: Rust `pub` 公开导出符号识别纳入 `Exports Coverage`
- **GIVEN** 新增或修改 `.rs` 生产文件，包含 `pub fn`、`pub async fn`、`pub struct`、`pub enum`、`pub trait`、`pub type`、`pub const`、`pub static`，以及 `pub(crate)`、`pub(super)`、`pub(in crate::x)` 与注释/字符串中的伪 `pub` 声明
- **WHEN** 运行 `computeDiffToTestAudit`
- **THEN** 仅提取公开 `pub` 导出符号并统计其在测试中的引用覆盖率，排除受限可见性与注释/字符串伪匹配

### Requirement: STRICT 探针 `specHash` 重绑免死锁与失败计数防绕过
`runChangeProbes`（`src/core/probe-runner/orchestrator.ts`）在校验 `MAX_PROBE_ATTEMPTS` 时 MUST 区分「通过后因 `spec.md` 更新触发 `specHash` 变更的重绑」与「失败探针的循环改写」：
- 当上一回执 `codeFingerprint === fpBefore` 且 `exitCode === 0` 且 `specHash !== audit.specHash` 时，允许重置该新 `specHash` 的尝试计数（消除 `finish` 要求重跑 `probe` 而 `probe` 报 2 次上限的 Catch-22 死锁）。
- 当上一回执 `exitCode !== 0`（失败）或 `specHash` 未变时，MUST 严格保留基于 `codeFingerprint` 的尝试计数，绝不允许通过修改 `spec.md` 绕过 `MAX_PROBE_ATTEMPTS` 2 次上限。
- 同时 `verifyCargoProbeExecution` 在收到显式 `stderrOutput`（含空串）时 MUST 强制校验 `stderr` 含 `Running ...tests/<stem>.rs (`；`module-mismatch.ts` MUST 支持 `-pl !:mod` 嵌套排除与 `-f <parent>/pom.xml -pl :mod` 作用域匹配；`isProbeCommandCompatibleWithStack(..., 'rust')` MUST 拒绝 `node`/`deno`/`tsx`/`ts-node`/`ruby`/`php`。

#### Scenario [S1]: 通过探针后修订 `spec.md`（`specHash` 变化）可正常重跑 `specrule probe` 并消除死锁
- **GIVEN** 某变更在相同 `codeFingerprint` 下已通过 2 次 `specrule probe`（`exitCode: 0`, `attempts: 2`），随后更新 `spec.md` 导致 `specHash` 改变
- **WHEN** 重新执行 `specrule probe <id>`
- **THEN** 允许重新执行并签发绑定新 `specHash` 的通过回执（`attempts: 1`, `exitCode: 0`），不再死锁报 `Reached hard limit of 2 probe attempt(s)`

#### Scenario [S2]: 失败探针修改 `spec.md` 绝不得重置 `MAX_PROBE_ATTEMPTS`，且空 `stderr` 伪造与 `-pl !:mod`/异构栈均被拦阻
- **GIVEN** 某变更在相同 `codeFingerprint` 下已连续失败 2 次 `specrule probe`（`exitCode !== 0`, `attempts: 2`）并修改 `spec.md` 企图重置次数；以及空 `stderr` 的 Cargo stdout 伪造输出、Maven `-pl !:service-a` / `-f parent/pom.xml -pl :service-a`、Rust 下 `node --test` / `tsx`
- **WHEN** 执行 `specrule probe`、`verifyCargoProbeExecution`、`assertProbeDirMatchesConfiguredCommand` 与 `isProbeCommandCompatibleWithStack`
- **THEN** 失败探针修改 `spec.md` 仍被 `PROBE_INVALID` 硬拦；空 `stderr` 伪造返回 `ok: false`；`-pl !:service-a` 拦截 `modules/service-a/src/test/java`、`-f parent/pom.xml -pl :service-a` 放行 `parent/modules/service-a/src/test/java` 且拦截 `other/service-a/src/test/java`；`node`/`deno`/`tsx`/`ruby`/`php` 在 `'rust'` 栈返回 `false`

### Requirement: Cargo Workspace Single-Source Deduplication and Full Exclude Globs
`src/core/probe-runner/cargo-workspace-advisor.ts` MUST reuse `src/core/red-receipt/cargo-workspace.ts` as the single source of truth for TOML parsing, dotted `package.name` / `workspace.*` detection, and member enumeration. `matchCargoExcludePattern` MUST support `**` (cross-segment) and `?` (single non-slash char) in linear time without backtracking, and virtual-workspace advice MUST clarify native `// specrule-probe-dir` zero-config support alongside optional manual-cmd setup.

#### Scenario [S1]: Deduplicated virtual-workspace detection honors `**` and `?` excludes and dotted root package
- **WHEN** `Cargo.toml` defines `exclude = ["crates/exp/**", "crates/tmp?"]` or dotted `package.name = "root-pkg"`
- **THEN** both `listSafeCargoWorkspaceMembers` and `detectMultiModuleManualProbeAdvice` exclude `crates/exp/nested` and `crates/tmp1`, retain `crates/tmp12` and `crates/ok`, and dotted root `package.name` is NOT misclassified as a virtual workspace

### Requirement: Multi-Module Scope Mismatch Guard Precision
`assertProbeDirMatchesConfiguredCommand` in `src/core/probe-runner/module-mismatch.ts` MUST reject POSIX absolute `.csproj` mismatches, avoid letting optional `-tl`/`--tl`/`--terminal-logger` flags swallow positional `.csproj` targets, recognize plural Gradle `*Tests` tasks (`:app:allTests`), and stop Maven `:artifact` segment matching once entering `src`/`test`/`tests`/`java`/`kotlin`/`main`.

#### Scenario [S2]: Rejects POSIX `.csproj`, `--tl` flag swallow, Gradle `*Tests`, and Maven `src/test/java` package decoys
- **WHEN** configured `probeCommand` targets another module via `/abs/repo/Other.Tests/Other.Tests.csproj`, `dotnet test --tl Other.Tests/Other.Tests.csproj`, `./gradlew :service-a:allTests`, or `mvn -pl :service-b test` against `service-a/src/test/java/service-b`
- **THEN** `assertProbeDirMatchesConfiguredCommand` throws `PROBE_INVALID` on every cross-module mismatch and accepts matching targets cleanly

### Requirement: Rust Native Probe Fail-Closed Binary, Incompatible Filter Fallback, and Stream-Safe Verification
`planRustProbeRunner` MUST fail closed with `PROBE_RUNNER_REQUIRED` when no out-of-repo system `cargo` binary exists on `PATH`, and MUST NOT select a configured same-crate `probeCommand` carrying incompatible target filters (`--lib`, `--bins`, `--bin`, `--doc`, `--examples`, `--example`, `--benches`, `--bench`, `--test <other>`, or `--exclude <pkg>`), falling back cleanly to native `cargo test [-p <pkg>] --test <stem>`. `execCommandWithTimeout` and `verifyCargoProbeExecution` MUST preserve head+tail on large output and verify probe execution accurately from separated `stderr` + `stdout` even when OS pipe chunks interleave out of order, while remaining spoof-proof and zero-test-proof.

#### Scenario [S3]: Enforces cargo fail-closed, incompatible filter fallback, and pipe-interleaving-safe verification
- **WHEN** `PATH` has no system `cargo`, or same-crate `probeCommand` contains `--lib`/`--doc`/`--test other`/`--exclude <pkg>`, or `stdout` flushes before `stderr` in `verifyCargoProbeExecution`
- **THEN** missing `cargo` throws `PROBE_RUNNER_REQUIRED`, incompatible `probeCommand` falls back to native `--test <stem>`, interleaved legitimate output passes with separated `stderr`/`stdout`, and spoofed or 0-test outputs fail closed

### Requirement: Symmetric Attached `-p<pkg>` and `-p=<pkg>` Rust RED Specialization
`specializeRustRed` in `src/core/red-receipt/driver-specializers.ts` MUST parse `-p <pkg>`, `--package <pkg>`, `--package=<pkg>`, `-p=<pkg>`, and `-p<pkg>` identically across both `baseTokens` and `appended` arguments with identical workspace containment and conflict checks.

#### Scenario [S4]: Accepts valid attached `-p<pkg>`/`-p=<pkg>` and rejects invalid or conflicting packages
- **WHEN** `specializeRustRed` receives `-p<pkg>` or `-p=<pkg>` in `baseTokens` or `appended`
- **THEN** valid workspace members match cleanly while unknown, malformed, or conflicting package filters are rejected

### Invariant: Python `unittest` 点号白名单绝不得放行任意标准库/内置/非测试模块执行、软链或仓外路径逃逸及危险 CLI 参数注入，且纯 Java 计数与负向覆盖补齐绝不得破坏既有 8 语言单测与 `CONTRACT_TEST_SHRINK` 基线。

### Invariant: 任何编译型自动盲探针严禁修改用户构建文件（`.csproj`/`CMakeLists.txt`）或放宽 `shell: false`，遇到多测试项目歧义、类名冲突或 0 测试通过必须 fail-closed；未获真实 GUI 客户端加载证据绝不将实验性 IDE 适配器标为 `verified`。

### Invariant: JVM 启动器与 Maven 自动探针严禁使用 `shell: true`、严禁无授信执行仓内 `./mvnw`/`./gradlew` 或读取仓内 `.mvn/jvm.config`，所有外部二进制与 JAR 路径必须经 `fs.realpathSync.native` 校验位于系统安装根内且严格在仓库外部；多模块 POM、类名碰撞与 Surefire 0-测试通过必须 fail-closed。

### Invariant: L1 Git 守卫零覆盖且 handoff 绝对只读

### Invariant: STRICT 盲探针 MUST 严格绑定全树 `codeFingerprint` 与 `specHash` 且全仓仅此一套校验函数；`cargo-virtual-workspace` 建议器 MUST 严格只读且拒绝任何软链、Junction 或路径穿越。

### Invariant: Rust 工作区成员解析绝不得跟随软链、越出仓库边界、放行 `exclude` 排除目录或未声明假 crate，也不得被 TOML 注释与多行 `"""`/`'''` 字符串内的伪造 `[package]`/`members` 欺骗；活规范雷达精度收敛绝不得丢失精确路径、别名、目录前缀或合法语义能力域命中。

### Invariant: Wave 9 Python 引擎修复绝不得放松标准库防遮蔽、软链防逃逸与 RED 装饰器防跳过红线
- 严禁向 `PYTHONPATH` 注入全仓盲扫结果、仓外软链或含标准库撞名文件的目录；严禁吸收任何 RED 既有测试块装饰器或含 `skip`/`lambda`/`eval`/`builtins` 的装饰器；`specrule-forbid` 保持原文 fail-closed 扫描。

### Invariant: 多模块探针配置向导绝不得在非交互/`--yes`/`--module` 路径下静默猜选模块或自动授信命令，绝不得破坏既有 `specrule/config.yaml` 注释、跟随软链或覆盖既有受信任验证命令集，且不得增加顶层 CLI 子命令数量。

### Invariant: 原生精准 Cargo 探针优先策略绝不得破坏显式 `--cmd`（`runnerKind === 'custom'`）既有挂载测试行为，不得将异构栈 `probeCommand` 喂给 `.rs` 探针，不得对未限定子模块的根级 Maven/Gradle/C# 命令误报模块错配，且不得改变 Rust `pub(crate)`/`pub(super)` 私有边界。

### Invariant: 失败探针（`exitCode !== 0`）的 `MAX_PROBE_ATTEMPTS` 上限严禁因 `spec.md` 改动而重置；仅 `exitCode === 0` 且 `specHash` 真实变化时允许重绑。

### Invariant: `matchCargoExcludePattern` 与 `assertProbeDirMatchesConfiguredCommand` 必须保持线性时间无回溯且 fail-closed，不得因参数变体放行跨模块或被排除 crate。

### Invariant: `verifyCargoProbeExecution` 仅以 `stderr` 中的 `Running tests/<stem>.rs (...)` 为执行权威，严禁被 `stdout` 伪造或 `0 passed` 旁路。
