# Delta Specification: spec-engine

## ADDED Requirements

### Requirement: 真实老代码词法加固、第 3 周 30 次归档防膨胀守卫与多模块 `manual-cmd` 傻瓜化配置建议器
遵循既有 `specrule/specs/spec-engine/spec.md` 不变量，引擎 MUST 在不引入第三方原生/WASM 依赖的前提下保障真实存量代码兼容性与长期使用稳定性：
1. **JS/TS 参数化测试全链路支持（`block-extract.ts` & `test-counter.ts`）**：`locateLiveTestBlockSpans` / `extractTestBlocks` 与 `countTestCases` MUST 同源识别 `it.each(...)('title', fn)`、`test.each(...)('title', fn)`、反引号表驱动 `` it.each`...`('title', fn) `` / `` test.each`...`('title', fn) `` 及 `.concurrent.each` / `.for`，按每个调用保守提取 1 个 RED 块与 1 个用例计数；MUST 严禁将 `describe.each`、`it.skip.each`、`test.skip.each`、`it.todo`、`xit`/`xtest` 计为有效测试块或通过膨胀计数绕过 RED 守恒。
2. **C# 条件编译分支栈大括号平衡（`csharp-lexer.ts`）**：`extractCSharpTypesWithNamespaces` MUST 识别行首 `#if` / `#elif` / `#else` / `#endif` 预处理指令并维护分支栈（各互斥分支均从入栈时的 `entryDepth` 起算，并在 `#endif` 合并），确保两支各含 `{` 时 `#endif` 之后的顶层测试类仍保持 `isNested: false` 并被 `extractCSharpProbeTestClasses` 正确发现，同时继续准确识别真实嵌套类（`isNested: true`）与 4 引号原生字符串。
3. **第 3 周长期膨胀防稀释与只读健康提醒（`spec-index` & `doctor`）**：`querySpecContext` 与 `renderTopInvariantsBanner` MUST 在读时对规范化重复不变量去重并严格遵守行数上限（`<= maxLines`），30 次连续 `archive` 后单次上下文注入必须收敛且 `contractTests` 基线只增不减；`specrule doctor` MUST 对超长活规范（`> 400` 行）或含重复不变量的活规范输出只读 `warn` 提醒，且 `doctor --fix` MUST 绝不自动删改任何活规范正文或不变量。
4. **多模块 `manual-cmd` 傻瓜化配置建议器（`multimodule-advisor.ts`、`runner-detect.ts`、`doctor.ts`）**：当纯只读扫描发现多模块 Maven（非空 `<modules>`）、多子项目 Gradle（`settings.gradle(.kts)` `include`）、多测试项目 C#（`.sln` / 多 `.csproj` / Unity `Assets/Scripts`）或 C/C++ `CMakeLists.txt` 且未配置 `probeCommand` 时，MUST 在 `PROBE_RUNNER_REQUIRED` 报错与 `doctor` 诊断中并列输出可直接复制进 `specrule/config.yaml` 的 `probeTargetDir` + `probeCommand` YAML 候选片段（标注来源文件；单模块与空 `<modules>` 不误报）；MUST 绝不自动写入 `config.yaml`、绝不替用户猜测默认模块、绝不注入 `-q`/`|| exit 0`/`-DskipTests`。

#### Scenario [S1]: JS/TS `it.each` / `test.each`（数组与反引号模板）正确提取 RED 块与计数且排除 `describe.each` / `skip`
- **GIVEN** 包含 `describe.each`、`it.each([[1,2],[3,4]])('[S1] ...', ...)`、`` test.each`a | b\n1 | 2`('[S2] ...', ...) ``、`it.concurrent.each` 及 `it.skip.each` / `test.todo` 的 TS 测试文件
- **WHEN** 调用 `extractTestBlocks` 与 `countTestCases`
- **THEN** 仅提取有效执行测试块（含 `[S1]`、`[S2]` 与 `.concurrent.each` 共 3 块，`countTestCases === 3`），严格排除 `describe.each`、`it.skip.each` 与 `test.todo`。

#### Scenario [S2]: C# `#if`/`#elif`/`#else`/`#endif` 互斥分支开括号不漂移大括号深度，顶层类与真实嵌套类均准确识别
- **GIVEN** C# 文件在首个类的成员方法内包含 `#if DEBUG { #else { #endif }`（两支各含 1 个 `{`），其后声明顶层 `public class RealTest`（内部含真实嵌套类 `public class InnerHelper`）及 4 引号原生字符串内的伪 `partial class`
- **WHEN** 调用 `extractCSharpTypesWithNamespaces` 与 `extractCSharpProbeTestClasses`
- **THEN** `RealTest` 判定 `isNested: false` 并被 `extractCSharpProbeTestClasses` 发现，`InnerHelper` 仍判定 `isNested: true`，4 引号原生字符串内伪声明不触发 `hasPartial`。

#### Scenario [S3]: 30 次连续真实归档第 3 周压测验证上下文读时去重收敛、`contractTests` 单调保留及 `doctor` 膨胀只读提醒
- **GIVEN** 隔离 Git 仓库连续创建并归档 30 个变更，向同一活规范累加需求与部分重复不变量（总行数超过 400 行）并绑定既有 `contractTests`
- **WHEN** 执行 `querySpecContext`、`renderTopInvariantsBanner`、`specrule doctor --json` 与 `specrule doctor --fix --json`
- **THEN** `querySpecContext` 行数严格收敛（`<= 80` 行）且不变量读时去重、`renderTopInvariantsBanner` 严格 `<= 8` 行、既有 `contractTests` 基线完整保留未缩水；`doctor` 输出活规范膨胀/重复不变量 `warn` 提醒，且 `doctor --fix` 严禁修改活规范 `spec.md` 任何字节。

#### Scenario [S4]: 多模块 Maven / Gradle / C# `.sln` / C++ `CMakeLists.txt` 生成只读可复制 `manual-cmd` YAML 片段且单模块不误报
- **GIVEN** 分别构造多模块 Maven（`<modules>` 含 2 个模块）、多子项目 Gradle（`settings.gradle.kts` `include(":app", ":core")`）、多 `.csproj` 解决方案、C++ `CMakeLists.txt`，以及单模块 Maven 与空 `<modules>` 仓库
- **WHEN** 调用多模块建议器并触发 `PROBE_RUNNER_REQUIRED` 或 `specrule doctor`
- **THEN** 4 类多模块/C++ 仓库均返回并列候选的 `probeTargetDir` + 安全 `probeCommand` YAML 片段（标注来源文件、不含 `-q`/`|| exit 0`/`-DskipTests`）且 `specrule/config.yaml` 字节未变；单模块与空 `<modules>` 仓库不误报多模块建议；版本锁与 `CHANGELOG.md` 同步至 `v0.10.5`。

### Invariant:
- 参数化测试提取与计数 MUST 保守且绝不放水（禁止将 `describe.each`/`skip`/`todo` 计为有效测试）；多模块 `manual-cmd` 建议器与活规范膨胀提醒 MUST 严格只读（绝不自动写入 `config.yaml`、绝不替用户选择模块、绝不删改任何活规范 `Invariant` 或 `contractTests` 基线）。
