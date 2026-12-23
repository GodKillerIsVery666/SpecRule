# Delta Spec: spec-engine

## ADDED Requirements

### Requirement: 活规范上下文截断优先级保底与零噪音术语表提示
`querySpecContext` 在执行 `maxLines` 行数截断时 MUST 优先保底高危告警（`storeWarnings`、`activeOverlaps`、`specrule-forbid` 活跃护栏），禁止因命中过多能力域摘要而静默截断高危告警；当项目存在 `specrule/GLOSSARY.md` 或 `GLOSSARY.md` 时输出单行可选术语提示，缺省不存在时保持零噪音。

#### Scenario [S1]: 能力域摘要溢出时优先保底存储重叠与护栏告警
- **WHEN** 仓库存在超过 25 个活规范能力域且同时存在活跃变更重叠、活跃 `specrule-forbid` 护栏与存储告警，并以 `maxLines: 20` 或默认 `80` 调用 `querySpecContext`
- **THEN** 输出总行数不超过 `maxLines`，且所有高危告警均完整保留不被截断，仅裁剪低优先级能力域摘要并附截断提示

#### Scenario [S2]: GLOSSARY.md 存在时提示且缺失时零噪音
- **WHEN** `specrule/GLOSSARY.md`（或根目录 `GLOSSARY.md`）存在时调用 `querySpecContext`；以及二者均不存在时调用 `querySpecContext`
- **THEN** 存在时输出单行领域术语表提示；不存在时不输出任何 `GLOSSARY` 提示且不自动创建文件

### Requirement: 零依赖多语言词法器五项裂纹止血
`src/core/lexer.ts` MUST 修复 Python 三引号转义截断、Rust/Kotlin 嵌套块注释、Go 原生反引号与 JS/TS `${...}` 模板插值混淆、关键字前导正则误判及 C# 11+ 四引号原始字符串解析，并保持默认 C-family 语义零回归。

#### Scenario [S3]: Python 三引号转义与 Rust/Kotlin 嵌套块注释精确剥离
- **WHEN** 对包含 `"""hello \"\"\" # kept"""` 的 Python 源码以及开启 `nestedBlockComments` 的 Rust/Kotlin `/* outer /* inner */ still */ let x = 1;` 执行词法剥离
- **THEN** Python 保留 `# kept` 不提前截断；Rust/Kotlin 完整剥离嵌套注释并仅保留 `let x = 1;`；默认非嵌套 C-family 下 `/* a /* b */ const x = 1;` 仍保留 `const x = 1;`

#### Scenario [S4]: Go 原生反引号与 JS 模板插值、关键字前导正则及 C# 11+ 四引号原始串解析
- **WHEN** 分别扫描 Go 原生反引号 `` `C:\path\` ``、JS 嵌套模板 `` `a ${ `b` /* c */ } d` ``、`return /a\/b/g` 与 `obj.return / 2`、C# 11+ `""""hello """ // keep""""` 及 Rust `r#"raw"#`
- **THEN** Go 反引号不将 `\` 视作转义；JS 模板正确处理 `${...}` 内嵌套反引号与注释；关键字后正则不误判为除法而成员属性后仍判为除法；C# 四引号原始串保留内部 `// keep` 且 `stripCommentsAndStrings` 不丢失 Rust 原始串后续字符

### Requirement: 多框架断言识别、可扩展配置与多行防篡改守卫
`assertion-scan.ts` MUST 内置支持 Mockito `verify(`、FluentAssertions `.Should().<Method>` 与 JS `expect.assertions`/`expect.soft`/`expect.extend`，支持 `config.yaml#verification.extraAssertionPatterns`（带语法与 ReDoS 防护），对多行断言提取完整平衡括号与链式匹配器；`skeleton-guard.ts` MUST 拦截 `describe`/`context`/`suite` 顶层遮蔽与属性篡改。

#### Scenario [S5]: 内置多框架断言与安全可扩展 extraAssertionPatterns
- **WHEN** 扫描含 Java `verify(repo).save(u)`、C# `res.Should().Be(42)`、JS `expect.soft(x)`/`expect.assertions(1)`/`expect.extend(...)` 或配置了 `verification.extraAssertionPatterns`（含合法模式与恶意 ReDoS/非法正则）的测试文件
- **THEN** 合法内置与自定义断言均准确计数与提取；成员调用 `helper.verify(x)`、孤立 `.Should()` 不误计；非法或灾难性回溯正则被静默忽略且不崩溃

#### Scenario [S6]: 多行平衡括号与链式断言防削弱篡改
- **WHEN** 测试块包含跨行 `expect(\n  actual\n).toBe(expected)` 并在 GREEN 阶段把 `.toBe(expected)` 篡改为 `.toBeDefined()` 或 `.not.toBe(expected)`
- **THEN** `extractAssertionTokens` 提取完整跨行平衡跨度与链式调用，前后 token 严格不一致并触发 RED 守恒阻断；多行 Java `throw\n new AssertionError(...)` 保持零回归

#### Scenario [S7]: skeleton-guard 拦截 describe/context/suite 顶层遮蔽与篡改
- **WHEN** 在 GREEN 阶段于测试块外新增 `const describe = ...`、`function suite() {}`、`context = () => {}` 或 `describe.skip = () => {}`
- **THEN** `hasTopLevelShadowingOrRebinding` 与 `verifyRedReceiptAtGreen` 明确检出并拒绝放行

### Requirement: 活规范索引防膨胀与参数化重构友好契约守卫
`store-sync.ts` MUST 将单能力域 `aliases` 封顶为最近 32 条；`checkLivingContractIntegrity` MUST 在严格防止真实删测与伪参数化缩水的前提下，放行等效覆盖的参数化测试重构。

#### Scenario [S8]: aliases 单能力域 32 条上限淘汰旧记录
- **WHEN** 同一能力域经多次重命名/淘汰累计产生超过 32 条 `aliases`
- **THEN** 落盘 `spec-index.json` 中该能力域 `aliases.length <= 32`，且保留最新产生的别名

#### Scenario [S9]: CONTRACT_TEST_SHRINK 参数化重构友好放行与反绕过
- **WHEN** 将 3 个独立单测重构为含 3 组数据的 `it.each`/`[Theory]`+`[InlineData]`/`@pytest.mark.parametrize`/`@ParameterizedTest`+`@CsvSource` 且保留真实断言；对比直接删减为 1 个普通测试或 1 组数据的伪参数化测试
- **THEN** 真实等效参数化重构通过 `checkLivingContractIntegrity` 不报 `CONTRACT_TEST_SHRINK`；非参数化删测、数据行数萎缩的伪参数化及 0 断言空壳均继续严格报 `CONTRACT_TEST_SHRINK`

### Requirement: 适配器 L0/L1/L2 软硬分级透明化与零膨胀技能升级
`specrule tools` 与中英文 README MUST 诚实标示适配器约束层级（L0 软规则 / L1 可选 Git 钩子 / L2 宿主原生拦截）与词法护栏工程边界；核心技能 MUST 以零运行时成本吸收 `grilling` 四铁律（含 `quick` 豁免、最多 2 轮封顶与防锚定）、Seams 边界与 TDD 四反模式。

#### Scenario [S10]: specrule tools 暴露 enforcementTier 且中英文 README 对齐透明分级
- **WHEN** 执行 `runToolsCommand({ json: true })` 与终端输出，并检查 `README.md` 与 `README_en.md`
- **THEN** `claude` 与 `antigravity` 标记为 `L2-native-hooks`，其余 22 个适配器标记为 `L0-soft-rules`，文档包含 L0/L1/L2 分级、诚实护栏定位与 `extraAssertionPatterns` 说明

#### Scenario [S11]: 技能文档零膨胀升级与 .agents/skills 一致性
- **WHEN** 检查 `skills/specrule-{explore,propose,tdd,review}/SKILL.md` 及同步后的 `.agents/skills/`
- **THEN** `specrule-explore` 包含 `grilling` 四铁律、`quick` 豁免、2 轮封顶与防锚定；`propose`/`tdd`/`review` 包含 Seams 与 TDD 四反模式；且仓库 `.agents/skills/` 与 `skills/` SHA-256 完全一致

## Invariants

### Invariant: 零原生依赖、零循环依赖与确定性安全守恒
所有词法修复、自定义正则断言与参数化重构放行 MUST 维持零原生/WASM 依赖、`src/` 零运行时循环依赖、文件 soft budget `< 700` 行，且不得引入 ReDoS 或绕过真实删测/篡改的缺口。
