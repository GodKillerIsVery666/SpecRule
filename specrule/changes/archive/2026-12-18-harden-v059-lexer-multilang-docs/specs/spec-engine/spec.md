## ADDED Requirements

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

### Invariant: 零外部原生/WASM 依赖，词法与多语言增强绝不得破坏既有 JS/TS/Python 全部 91 项单测与既有 RED 守恒/契约防删/探针硬上限门禁。
