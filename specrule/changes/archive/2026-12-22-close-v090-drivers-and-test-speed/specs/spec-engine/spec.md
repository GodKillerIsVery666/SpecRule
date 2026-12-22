# 增量规范：spec-engine

## ADDED Requirements

### Requirement: LanguageDriver 表驱动编译型 RED 单目标闭环与诚实能力表
- `src/core/red-receipt/language-drivers.ts` MUST 为全部 8 种内置语言显式声明 `redSpecialization: 'supported' | 'planned'` 与 `autoProbe: 'native' | 'manual-cmd'`（JS/TS、Python、Go、Rust 为 `native`；Java、Kotlin、C#、C/C++ 诚实标注为 `manual-cmd`），并在每个驱动上绑定 `specializeRedCommand` 执行钩子。
- `parseTrustedBaseRedSpecialization()` MUST 通过 `getAllLanguageDrivers()` 统一分发，彻底消除语言硬编码 `if` 链，并严格拦截仓内伪造可执行文件、shell 元字符与危险参数（如 `dotnet --settings`/`-p:`、`mvn -DargLine=`/`-f`/`-s`、`gradle -I`/`-P`/`-D`、`ctest -S`/`--test-dir`/`-O`）。

#### Scenario: [S1] 编译型四工具链安全单目标 RED 特化放行与危险参数阻断
- GIVEN 已在信任库中授权对应基础测试命令（`dotnet test` / `mvn test` / `gradle test` / `ctest`）
- WHEN 调用 `parseTrustedBaseRedSpecialization()` 或 `diagnoseTrustedBaseRedSpecialization()` 传入合法只读单目标过滤参数（`--filter` / `-Dtest=` / `--tests` / `-R`）
- THEN 系统通过对应 `LanguageDriver.specializeRedCommand` 放行并返回 `shell: false` 安全的 `{ exe, args }`；当传入任意危险构建/脚本/配置参数、缺失过滤目标或试图指向仓内伪造二进制时，MUST 严格拒绝。

#### Scenario: [S2] 结构化特化诊断原因透出与真机 dotnet RED 验证
- GIVEN CLI `--red --test` 覆写未通过自动特化
- WHEN 调用 `diagnoseTrustedBaseRedSpecialization()` 或执行非 TTY `specrule verify <id> --red --test ...`
- THEN MUST 返回携带 `driverId`、`reasonCode` 与人类可读 `reason` 的结构化诊断（而非静默 `null`），且绝不在诊断输出中回显危险 shell 元字符；在安装有 `dotnet` SDK 的环境中，真实 C# 项目的 `dotnet test --filter` RED→GREEN 闭环 MUST 通过。

#### Scenario: [S3] 诚实能力表与模块化行数硬帽
- GIVEN 全仓源码与能力文档
- WHEN 校验 `getAllLanguageDrivers()`、`tests/docs-consistency.test.ts` 与 `npm run lint:size`
- THEN 全部 8 个驱动均具备可执行 `specializeRedCommand` 钩子与准确的 `redSpecialization`/`autoProbe` 元数据，且所有模块化文件行数严格 `<= 800` 行。

#### Scenario: [S4] 重型测试长尾并发提速不损覆盖率
- GIVEN 仓库既有 48 个测试套件
- WHEN 对 Top 长尾重型 Git/CLI 测试文件采用独立临时目录局部清理与安全并发执行
- THEN 全仓总测试数与断言数绝不得减少，且无跨用例临时目录冲突或回归。

### Invariant: 零静默绕过且不破坏既有 4 语言特化与跨平台安全边界
- 新增编译型 `LanguageDriver` 特化 MUST 严格限定为只读单目标过滤参数（`shell: false`、系统 PATH 仓外可执行文件解析），绝不得削弱既有 Vitest / Cargo / Pytest / Go 的信任守卫、`node_modules` 外部符号链接阻断、或跨 Windows/macOS/Linux 原生运行契约。
