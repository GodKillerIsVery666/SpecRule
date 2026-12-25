# Delta Specification: tdd-verification

## ADDED Requirements

### Requirement: 多套件结构化 RED 执行计数、Stub 未实现精准分类与轻量化收尾提示
`classifyRedOutput` MUST 汇总全部结构化测试 runner 汇总行执行数（Cargo `test result:`、Vitest/Jest/Pytest/Dotnet/Surefire/TAP/`node:test` 等），仅在全局结构化执行数为 0 且命中零测试模式时判 `Zero tests were executed`（防止测试标题含 `"1 failed"` 伪造计数）；对于占位符作弊拦截，MUST 仅拦截测试本身期望 `not implemented`/`TODO`/`NotImplementedError` 的断言，而不再误杀正常业务断言或未捕获 stub 抛出的 `Error: not implemented`；同时在空 `testCommand` 传 `--test` 成功、Rust `src/*.rs` 追溯缺失及 `sync --split-plan` 时输出单行低噪音行动提示。

#### Scenario [C4]: 多 crate Cargo Workspace 含空套件不误报零测试且纯零测试与伪造标题仍严格阻断
- **GIVEN** 多 crate `cargo test --workspace` 输出（一 crate `0 passed; 20 failed`，另一空 bin `0 passed; 0 failed`），对比全仓仅 `0 passed; 0 failed` 或测试标题伪造 `"1 failed"` 但实际 0 执行的输出
- **WHEN** 调用 `classifyRedOutput(output, 101)`
- **THEN** 多 crate 真实失败被判定为 `strong`（`failedCount >= 20`）；全零执行与标题伪造均被判定为 `invalid`（`Zero tests were executed during RED run.`）

#### Scenario [C5]: 精准区分占位符期望作弊（invalid）与 stub 抛出 `not implemented`（strong/weak）
- **GIVEN** ① 测试明确 `toThrow('not implemented')` / `Expected: Error: TODO`；② `node:test` 业务断言失败且 stub 抛出 `Error: not implemented`（伴随真实 `AssertionError`）；③ 无业务断言的纯未捕获 `Error: not implemented` / `NotImplementedError` stub 抛错
- **WHEN** 调用 `classifyRedOutput(output, 1)`
- **THEN** 场景 ① 严格判 `invalid`；场景 ② 判 `strong` 不误杀；场景 ③ 判 `weak`（合法 stub 阶段 RED，不虚标为 `strong`）

#### Scenario [C6]: 空 `testCommand`、Rust 内联测试追溯缺失与 `--split-plan` 输出单行指引
- **GIVEN** `verification.testCommand: ""` 仓以 `--test` 验证通过、Rust 改动仅在 `src/lib.rs` 含内联测试导致 `SCENARIO_TRACE_INCOMPLETE`、以及执行 `sync --split-plan`
- **WHEN** 运行对应 CLI 流程
- **THEN** 分别输出建议持久化 `verification.testCommand`、将 `@spec` 测试置于 `tests/` 与优先使用 `--plan -` 的单行提示，且不改变任何既有门禁判定或退出码

### Invariant: `classifyRedOutput` 绝不得被测试名称中的伪造失败字样欺骗，对 0 测试执行、语法错误与显式期望 TODO/not implemented 的占位作弊必须保持 fail-closed 拦截。
