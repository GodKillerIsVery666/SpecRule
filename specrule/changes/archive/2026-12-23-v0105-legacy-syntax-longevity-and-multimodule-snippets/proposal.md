# 变更提案：v0.10.5 老代码语法加固、第 3 周长期膨胀压测与多模块 `manual-cmd` 傻瓜化建议器

- **目标**：按圆桌 `v74` 共识直击真实企业仓库三大高频痛点：
  1. **Bug A**：修复 JS/TS 参数化测试（`it.each(...)`、`test.each(...)`、反引号模板 `` it.each`...` `` / `` test.each`...` ``、`.for` 及 `.concurrent.each`）在 `extractTestBlocks` 漏提 RED 块与 `countTestCases` 漏计模板写法的问题（不把 `describe.each`/`skip`/`todo` 算作有效用例，保守计块绝不放水）；
  2. **Bug B**：修复 `csharp-lexer.ts` 在 `#if`/`#elif`/`#else`/`#endif` 条件编译两支各含 `{` 时大括号深度漂移导致 `#endif` 后顶层测试类被误判 `isNested: true` 漏检的问题，同时保持真实嵌套类判定不变；
  3. **第 3 周长期膨胀压测与只读防稀释**：实跑 30 次连续归档压测验证上下文与不变量横幅读时去重与行数收敛（契约测试基线只增不减），并在 `doctor` 增加只读活规范膨胀/重复不变量提醒（绝不自动删改不变量）；
  4. **多模块 `manual-cmd` 傻瓜化配置建议器**：纯只读扫描多模块 Maven/Gradle、多项目 C# `.sln`/Unity 与 C/C++ `CMakeLists.txt`，在 `PROBE_RUNNER_REQUIRED` 与 `doctor` 中并列输出可直接复制进 `specrule/config.yaml` 的 `probeTargetDir` + `probeCommand` YAML 候选片段（绝不自动写 `config.yaml`、绝不替用户猜默认模块、绝不注入 `-q`/`|| exit 0`）。
- **验证**：新增 `tests/v0105-legacy-syntax-longevity.test.ts`（`[S1]`–`[S4]`，含真实 30 次连续 `archive` 压测）强 RED 守恒 + 独立盲测探针 + 圆桌 `v75` 一致 `GO` + 全仓 `specrule finish`。
