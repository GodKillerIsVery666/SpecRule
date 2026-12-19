# spec-engine 增量规范（Delta Spec）

## ADDED Requirements

### Requirement: Cross-Process Trust Locking, Audited Contract Migration, Scoped Attribution, and Read-Only Guardrails
系统 MUST 在并发写入信任账本时提供跨进程互斥与 Windows `EPERM`/`EBUSY` 退避重试、在合法重构与废弃需求时提供受控可审计的契约迁移/退役通道、在多能力变更中精准归属契约测试并幂等去重 `Invariant`、在只读 Store 与活规范中支持机械强校验 `specrule-forbid` 护栏，并在无 `pytest` 的 Python 仓与 Autopilot 暂停场景提供可执行直指。

#### Scenario [H1]: 8 路并发写入 `trusted-commands.json` 零 `EPERM`、零丢写，且陈旧锁安全回收、只读目录快败
- **GIVEN** 8 个并发进程同时对同一 `trusted-commands.json` 反复执行 `trustVerificationCommands` 与 `isVerificationTrusted`，以及存在已死 PID / 超龄陈旧 `.lock` 文件、空锁文件、与不可写只读目标路径
- **WHEN** 执行跨进程加锁读写与 `writeFileAtomically`
- **THEN** 并发压测实现 0 `EPERM` 崩溃与 0 静默丢写；空锁在未超龄前视为存活不被误抢，过期陈旧锁通过原子改名复核安全回收，超时抛出 `TRUST_LOCK_TIMEOUT` 而绝不降级无锁写

#### Scenario [H2]: 合法 `MODIFIED`/`REMOVED` 契约迁移与退役通过审计门禁并清理僵尸账本，纯 `ADDED` 或伪造声明一律拦截
- **GIVEN** 既有活规范绑定 `tests/legacy-parser.test.ts`（基线 4），分别构造：① `MODIFIED` + `REMOVED`（含活规范真实存在的需求名）+ `<!-- specrule-migrate-contract: tests/legacy-parser.test.ts -> tests/v2-parser.test.ts -->`（3 条有效测试）；② `REMOVED` + `<!-- specrule-retire-contract: tests/legacy-parser.test.ts | Deprecated legacy line parser removed in v2 -->`；③ 反例：纯 `ADDED` 变更伪造迁移/退役指令、仅 `MODIFIED` 却偷减用例数、`newRel` 指向其他能力已有契约、空占位 `REMOVED` 或把 `oldRel` 原文当 reason
- **WHEN** 执行 `checkLivingContractIntegrity`、`buildReviewBrief` 与 `updateSpecIndex`
- **THEN** ①② 合法放行并在 `.review-brief.md` 强制曝光，归档后从 `spec-index.json` 清除旧绑定、绑定 `tests/v2-parser.test.ts`（`baselineTestCount: 3, counterVersion: 2`）并将已物理删除的 `paths` 移入 `aliases`；所有 ③ 类反例一律继续抛出 `CONTRACT_TEST_SHRINK` 阻断

#### Scenario [H3]: 多能力共用 `[S1]`/`[S2]` 时契约归属零跨能力污染、自身基线精准刷新且 `Invariant` 保序去重
- **GIVEN** 仓库中能力 `billing-calc` 已归档且 `tests/invoice-calc.test.ts` 含 `[S1]`/`[S2]`；随后能力 `notify-format` 提交并合并含 `[S1]`/`[S2]` 的 `tests/webhook-format.test.ts`（从 1 条增至 4 条）且增量规范重复声明既有 `### Invariant:`
- **WHEN** 执行 `scanScenarioTraceability`、`mergeDeltaSpec` 与 `updateSpecIndex`
- **THEN** `notify-format` 优先命中本变更优先集（`.red-receipt.json` / `mergedCommits` / `touchGlobs` / dirty git），`notify-format.contractTests` 精准刷新 `tests/webhook-format.test.ts` 基线为 `4` 且零混入 `tests/invoice-calc.test.ts`；合并后的活规范与索引中 `Invariant` 按 NFKC 保序去重不重复

#### Scenario [H4]: 只读 Store 与活规范 `specrule-forbid` 机械拦截新增违规生产代码，拒绝非法/ReDoS 规则与规则篡改
- **GIVEN** 只读外部 Store 与本地活规范声明 `<!-- specrule-forbid: /debug_skip_signature|bypass_auth/i | 严禁验签旁路开关 -->`，并分别测试：① 生产代码新增 `debug_skip_signature=False`（含跨行 hunk）；② 仅在注释或测试文件中提及 `debug_skip_signature`；③ 含嵌套量词 `(a+)+` 或量化分支 `(a|aa)+` 或语法错误的非法规则；④ 活跃变更试图删除/篡改基线活规范中的 `specrule-forbid` 行
- **WHEN** 执行 `checkForbidGuardrails` 与 `verify` / `finish`
- **THEN** ① 触发 `GUARDRAIL_VIOLATION`（附 `file:line` 与原因）硬阻断；② 注释与测试文件零误报放行；③ 触发 `FORBID_INVALID_RULE` fail-closed；④ 触发 `FORBID_RULE_TAMPER` 硬阻断

#### Scenario [H5]: Autopilot 协议要求暂停确认前先落盘草稿与精确字面量，无 `pytest` Python 仓输出 `unittest.TestCase` 探针直指
- **GIVEN** 启用中文协议渲染 `renderManagedInstructionBody`，以及一个变更 `.py` 生产文件且无 `pytest` 环境的 Python 仓库
- **WHEN** 生成协议指令、`.review-brief.md` 与 `PROBE_EVIDENCE_REQUIRED` 提示
- **THEN** 协议明确要求多文件 `full` 任务暂停确认前先 `specrule new` 落盘草稿并原样保留精确错误码/常量；Python 无 `pytest` 简报与探针提示明确指出须编写 `unittest.TestCase` 子类而非裸 `def test_*` 函数

### Invariant: 跨进程文件锁严禁在超时或错误时降级为无锁写或误删他人锁；受控契约迁移严禁向纯 `ADDED` 变更开口子，且基线取值必须严格来自 `spec-index.json`；`specrule-forbid` 护栏对未声明该指令的仓库必须 100% 零影响、零误报，对只读 Store 与基线规则必须防篡改 fail-closed。
