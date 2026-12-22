# 变更提案：close-v090-drivers-and-test-speed

## 背景
v0.8.0 拆分了 5 大核心单文件并引入 `LanguageDriver` 注册表，但编译型语言（C# `dotnet test`、Java/Kotlin `mvn test` / `gradle test`、C/C++ `ctest`）在 `language-drivers.ts` 中仅配置了元数据表壳，尚未接入 `command-policy.ts` 的受信任单目标 RED 特化分发，且失败时静默返回 `null`；同时全仓 48 个测试套件中前 6 个重型 Git/CLI 文件因文件内串行执行产生显著长尾耗时。

## 目标
1. 真正闭环 `LanguageDriver` 表驱动架构：为全部 8 种语言显式声明诚实能力矩阵（`redSpecialization` 与 `autoProbe`），通过 `driver-specializers.ts` 接入 `dotnet test --filter`、`mvn test -Dtest=`、`gradle test --tests`、`ctest -R` 只读单目标特化并移除 `command-policy.ts` 硬编码分支。
2. 导出 `diagnoseTrustedBaseRedSpecialization()` 提供结构化拒绝原因并在 `verify` 诊断中安全透出（消除静默 `null`）。
3. 消除 Top 长尾重型 Git 测试文件的串行瓶颈（零删用例、零削断言），维持所有模块化文件 `<= 800` 行红线。
