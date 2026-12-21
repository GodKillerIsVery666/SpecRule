# 变更提案：v0.7.0 跨模型交叉实测短板收口（Python 点号目标 / 单文件探针指引 / 纯 Java 统计）

## 动机
多模型交叉实测（12 组 4 题 × 3 模型）暴露了 3 类跨模型共性短板：
1. `parseSafeTargetedRedCommand` 与 `extractExplicitTestFilesFromCommand` 不识别标准 Python `unittest` 点号模块目标（如 `python -m unittest tests.test_signed_auth -v`），导致 SenseNova 与 DeepSeek 双双误撞 `VERIFY_COMMANDS_UNTRUSTED`；
2. 探针指引文案在 `.review-brief.md`、`protocol.ts` 与 `SKILL.md` 中仍写 `"2-3 executable adversarial probes"` / `"write >=2 probes"`，未写清“单文件（≤1 文件、2–4 用例、≤12 断言、≤150 行）”，且 `PROBE_TOO_LARGE` 未列出多余文件名，导致多模型反复建多个探针文件撞墙；
3. `countTestCases` 与 `NEGATIVE_ASSERT_REGEX` 未覆盖纯 Java 无 `@Test` 注解的零参 `void test_*()` 方法及无前缀 `assertThrows*`/`expectThrows*` 负向断言，导致 `Test Suite Delta` 与 `Negative/Error Coverage` 报 0。

## 范围
- `src/core/red-receipt.ts`：新增共享安全解析器 `resolvePythonUnittestDottedTestFile`，升级 `parseSafeTargetedRedCommand` 与 `extractExplicitTestFilesFromCommand`。
- `src/core/review-planner.ts`、`src/core/protocol.ts`、`src/core/probe-runner.ts`、`skills/specrule-review/SKILL.md`（及 `specrule update` 同步生成物）：统一单文件探针文案并输出冲突文件名。
- `src/core/traceability.ts`：补齐纯 Java 无注解 `void test_*()` 计数（与 `@Test`/`@Disabled`/`@Ignore` 去重）与去注释后的 `assertThrows*`/`expectThrows*` 负向断言统计。
