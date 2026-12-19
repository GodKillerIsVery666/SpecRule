# spec-engine 增量规范（Delta Spec）

## ADDED Requirements

### Requirement: Cross-Language Risk Path Tokenization, 8-Language Test Case Counting, and Non-Standard Git Hardening
系统 MUST 支持跨语言 PascalCase/CamelCase 路径风险识别、按扩展名分流的 8 语言统一测试用例计数与旧基线无损迁移、非标准 Git 布局切片 RED 守卫、白名单等号测试参数提取，以及永不截断的 `numstat -z` 审查统计过滤。

#### Scenario [G1]: PascalCase / CamelCase 路径准确命中风险分档且常见近似词零误报
- **GIVEN** 生产改动涉及 `src/AuthController.java`、`src/AuthenticationService.java`、`src/SecurityFilter.java`、`src/JWTVerifier.java`、`src/OAuth2Client.java`、`src/PaymentService.cs`（纯计算 vs 异步 I/O）与 `src/reconcile/LedgerPager.java`；另有近似非风险路径 `src/AuthorService.java`、`src/authentic.ts`、`src/ClockService.ts`、`src/Syntax.ts`、`src/Restore.ts`、`src/Tokenizer.ts`、`src/Secretary.java`
- **WHEN** 执行 `hasStrictRiskSignal` 与 `computeReviewPlan`
- **THEN** 高危安全路径触发 `strict`、`PaymentService.cs` 保持纯度逃逸（纯计算 `standard` / 含 I/O `strict`）、`LedgerPager.java` 触发 `standard`，而所有近似反例路径均保持 `light` 零误报

#### Scenario [G2]: 8 语言扩展名分流测试计数准确排除注释与跳过用例，并无损迁移旧 v1 契约基线
- **GIVEN** 分别包含 JS/TS、Python、Go、Rust（含 `#[tokio::test]` 与 `#[ignore = "reason"]`）、C++（含 `DISABLED_`）、C#（含 `[Fact(Skip="...")]`）、Java/Kotlin（含 `@Test`/`@ParameterizedTest`/`@Disabled`）的测试文件，以及在 `.ts` 字符串字面量或注释中出现 `@Test`/`def test_` 的反例；另存在未带 `counterVersion` 的旧 v1 `spec-index.json` 基线
- **WHEN** 执行 `countTestCases`、`updateSpecIndex` 与 `checkLivingContractIntegrity`
- **THEN** `traceability` 与 `spec-index` 复用同一计数结果且注释/字面量/跳过用例均不误计；Java/C#/C++/Rust-tokio 测试成功绑定 `contractTests`（标记 `counterVersion: 2`）；旧 v1 基线因口径收敛变小时不误拦 `CONTRACT_TEST_SHRINK`，但真实删除测试仍触发 `CONTRACT_TEST_SHRINK`

#### Scenario [G3]: 非标准 Git 布局（`--separate-git-dir` / bare 仓 / 旧版 Git porcelain）切片 RED 守卫一致生效且零误伤
- **GIVEN** 在 `--separate-git-dir` 仓库、bare 仓联动 worktree、以及 C-quote 空格路径的旧版 porcelain 输出下构造主工作树、已登记切片工作树、普通开发者工作树与超过 32 兄弟工作树的 bare 仓
- **WHEN** 执行 `recordRedReceipt` 与 `parseGitWorktreeListPorcelain`
- **THEN** 主工作树与普通开发者工作树一律放行，已登记切片工作树（含 `--separate-git-dir` 与 bare 仓）、主项 `prunable`、超上限 bare 兄弟数或损坏 `.specrule.yaml` 一律抛出 `RED_RECEIPT_INVALID`

#### Scenario [G4]: 白名单等号连写测试参数支持空格引号与反斜杠归一，拒绝非白名单与路径穿越
- **GIVEN** 已提交的 RED 测试文件 `tests/committed.test.mjs` 与含空格测试文件 `tests/with space.test.mjs`，分别传入 `--test=tests/committed.test.mjs`、`--test="tests/with space.test.mjs"`、`--file=tests\\committed.test.mjs`，以及非法干扰参数 `--test-timeout=5000`、`--reporter=junit.xml`、`--test=`、`--test=../outside.test.mjs`
- **WHEN** 执行 `recordRedReceipt`
- **THEN** 合法白名单等号参数精准收敛 RED 快照到目标测试文件（不拉入无关测试），非白名单键、空值与越界穿越路径均被拒绝忽略而不崩溃或逃逸 `projectRoot`

#### Scenario [G5]: 超深 Monorepo 路径下 `Tracked Diff Stat` 零 `specrule/` 泄漏且保留合法 `docs/spec.md` 与二进制文件
- **GIVEN** 在超过 180 字符的深层 Monorepo 变更目录中修改 `evidence.md`、`proposal.md`、`.specrule.yaml`，同时修改合法的 `docs/spec.md`、生产文件与二进制文件
- **WHEN** 执行 `buildReviewBrief`
- **THEN** `Tracked Diff Stat` 基于 `--numstat --no-renames --no-ext-diff --no-textconv -z` 完整过滤所有 `specrule/` 路径（零截断泄漏），准确展示生产文件、`docs/spec.md` 与二进制 `Bin` 行，且超过 40 行时优雅截断并附总计行

### Invariant: 风险路径 CamelCase 分词严禁将 `token`/`author`/`clock`/`syntax`/`restore` 误升档；统一 8 语言测试计数严禁把 `describe(` 或跳过用例计为有效测试，且对旧版 `spec-index.json` 必须兼顾零升级误拦与真实删测拦截；非标准 Git 布局守卫严禁误伤主工作树或普通开发者 worktree。
