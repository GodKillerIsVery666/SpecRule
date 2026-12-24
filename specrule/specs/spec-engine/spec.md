# spec-engine Specification

Core deterministic specification parsing, idempotent delta merging, unified diff preview, content-tree fingerprinting, verification evidence, two-stage review gating, and workspace visualization.

## Requirements

### Requirement: Deterministic Idempotent Delta Spec Merging
The merger SHALL apply `RENAMED`, `REMOVED`, `MODIFIED`, and `ADDED` delta sections in deterministic order while preserving document preambles, Chinese/English heading prefixes, and untouched living requirements. Re-applying an identical already-synced requirement MUST succeed idempotently, while conflicting duplicate definitions MUST fail fast.

#### Scenario: Merging delta operations into an existing living spec
- **GIVEN** an existing living spec under `specrule/specs/<capability>/spec.md`
- **WHEN** `specrule sync <change-id>` or `specrule archive <change-id>` merges a valid delta spec
- **THEN** renamed, removed, modified, and added requirements are applied cleanly with zero data loss on untouched requirements and original Chinese/English heading prefixes preserved

#### Scenario: Idempotent sync followed by archive
- **GIVEN** an active change whose delta specs were already merged via `specrule sync <change-id>`
- **WHEN** `specrule sync <change-id>` is re-run or `specrule archive <change-id>` executes later
- **THEN** identical requirements are treated as safe no-ops and archival succeeds atomically with backup and rollback protection

#### Scenario: Rejecting broken delta references and conflicting duplicates
- **GIVEN** a delta spec modifying/removing a nonexistent requirement or adding an existing requirement with different content
- **WHEN** `specrule validate`, `specrule sync`, or `specrule archive` runs
- **THEN** the engine reports explicit merge errors and blocks the operation

### Requirement: Dual Fingerprinting (Code vs Change Artifacts) and Hard Verification Gates
`specrule verify <change-id>` SHALL execute configured test, lint, and build commands via streaming hang detection (idle silence watchdog with process-tree CPU liveness probing, optional `maxTimeoutMs` ceiling, and graceful process-tree cleanup), record a deterministic code-tree workspace fingerprint excluding `specrule/changes/**` (cached across processes via `size + mtime` in OS temp storage), and require fresh trusted verification before `specrule archive`. `specrule review <change-id>` SHALL bind verdicts to BOTH the workspace code fingerprint and a dedicated change artifacts fingerprint (`proposal.md`, `design.md`, and delta `specs/**/*.md`).

#### Scenario: Recording passing command evidence with content-tree stability
- **GIVEN** an active change and configured verification commands
- **WHEN** `specrule verify <change-id>` passes and the user subsequently runs `git add`, `git commit`, checks off `tasks.md`, or updates `proposal.md` / `design.md`
- **THEN** the code workspace fingerprint remains valid and `evidence.md` plus `.specrule.yaml` keep fresh verification proof without falsely staling `verify`

#### Scenario: Detecting stale code verification or stale spec-artifact review
- **GIVEN** a verified and reviewed change
- **WHEN** source code, a Chinese-named file, `specrule/specs/`, or `specrule/config.yaml` is edited afterward, OR `proposal.md` / `design.md` / delta `specs/` is edited after review
- **THEN** code/config edits stale both `verify` and `review`, while change-artifact edits stale `review` (`REVIEW_STALE`) without falsely staling `verify`

#### Scenario: Protecting interactive and non-interactive users from untrusted repo verification commands
- **GIVEN** a newly cloned repository with unreviewed verification commands in `specrule/config.yaml` (or modified `package.json#scripts`)
- **WHEN** `specrule verify <change-id>` runs without `--trust`
- **THEN** interactive TTY prompts `[y/N]` (default N) while non-TTY / `--json` runs fail closed with exit code `3` and structured fix instructions

### Requirement: Single-Screen Phase Cards, Tiered Two-Stage Review with Structured Deferrals, and Deep Adapter Hygiene
SpecRule SHALL expose `specrule phase [change-id] --brief` (`<=30` lines, also echoed by `specrule new`) tailored to the active phase, echo single-source review tier plans and verbatim risk warnings at the end of passing `specrule verify`, compute deterministic review tiers (`light` / `standard` / `strict`) including untracked files and bounded `<=250`-line inline `-U3` review briefs via `specrule review <change-id> --plan --brief`, enforce structured `--defer <item>` (rejecting `CRITICAL`/`BLOCKING` tags, blocking empty or non-TTY autonomous `--defer-approved`, and never regex-scanning free-text `--notes`), scan cross-change conflicts in O(N), prune orphaned `specrule-*` adapter skill directories while preserving user skills, and verify SHA-256 skill content integrity inside `specrule doctor`.

#### Scenario: Single-screen phase guidance, bounded inline review brief, and non-TTY deferral lock
- **GIVEN** an active verified change
- **WHEN** `specrule phase <change-id> --brief`, `specrule review <change-id> --plan --brief`, and `specrule review <change-id> --stage1 pass --stage2 pass --defer "<item>"` run
- **THEN** `phase --brief` stays `<=12` lines, `review --plan --brief` stays `<=250` lines with inline `-U3` diffs, untracked previews, and `truncatedFiles`, `--defer` rejects `CRITICAL`/`BLOCKING` (`REVIEW_DEFER_BLOCKING`), non-TTY `--defer-approved` fails closed without leaking env overrides, and `doctor` flags drifted or orphaned `specrule-*` skills

### Requirement: Ultra-Fast Quick Closure, Active Living Spec Radar, and Bounded Post-Review Refresh
SpecRule SHALL scaffold only `.specrule.yaml` for `quick` mode, keep `design.md` optional in `full` mode, support single-command `specrule verify <id> --close --notes "<summary>"` (idempotently verifying, light-reviewing, and archiving clean `quick` changes while hard-rejecting with exit code `4` and auto-upgrading to `full` whenever `QUICK_RISK_EXCEEDED` or `QUICK_FORBIDDEN_PATH` triggers), maintain `specrule/spec-index.json` (excluded from workspace `codeFingerprint`) via `archive`/`sync` for bounded `<=80`-line `specrule context [paths...]` queries and `UNCOVERED_SPEC_REQUIREMENT` hints, auto-write `.review-brief.md` on passing `verify`, route `standard` to in-session `SECOND-PASS` and `strict` to a single blind adversarial probe subagent (`.probes/` cleaned on archive), enforce 6-gate `verify --refresh-review` for non-`strict` bounded fixes (`<=2` files, `<=40` lines, `<=1x`, zero deleted/shrunk tests), emit inline 3-line Flow Banners on non-`--json` lifecycle commands, and auto-run `validate --all` after `archive`.

#### Scenario: Quick closure escalation, context radar lookup, and bounded post-review refresh
- **GIVEN** a SpecRule workspace with indexed living specs and active changes
- **WHEN** `specrule verify <id> --close --notes "<summary>"`, `specrule context <paths...>`, and `specrule verify <id> --refresh-review` execute
- **THEN** clean `quick` changes archive in one command while risky `quick` changes fail closed with exit code `4` and auto-upgrade to `full`, `context` surfaces matched living-spec invariants within `<=80` lines, and `--refresh-review` succeeds once for bounded non-`strict` fixes while rejecting `strict`, oversized, repeat, or test-shrinking edits

### Requirement: Mechanically Verified TDD RED Receipts, Explicit Scenario Traceability, Living Contract Guards, and CLI Probe Receipts
SpecRule SHALL record tamper-evident TDD RED receipts (`specrule verify <id> --red`) capturing normalized test blocks and production token fingerprints and mechanically verifying RED-to-GREEN block preservation and production code change, scan explicit `[Sn]` / `@spec Sn` scenario tags on test declaration lines alongside a 3-line Diff-to-Test X-Ray, scaffold a 10-line micro `spec.md` (`[S1]`/`[S2]`/`Invariant`) in `quick` mode with a one-time exit-2 boundary gate and non-generic `--notes` enforcement on `verify --close`, bind historical `contractTests` with case-count baselines into `spec-index.json` blocking silent deletion or shrinkage (`CONTRACT_TEST_SHRINK`) while proactively injecting top `Invariant`s at session start, `new`, `verify`, and `.review-brief.md`, and execute isolated adversarial probes via `specrule probe <id>` (enforcing anti-empty checks, banning `tests/` imports, confirming production fingerprint immutability, writing `.probes/receipt.json`, gating `strict` subagent reviews with `PROBE_EVIDENCE_REQUIRED`, and supporting `--promote` into `tests/`).

#### Scenario [S1]: End-to-end SDD and TDD causal verification passes cleanly
- **GIVEN** a change with explicit `[S1]`/`[S2]` scenarios, a recorded RED receipt, matching test tags, intact bound living-spec contracts, and (for `strict`) a fresh passing `specrule probe` receipt
- **WHEN** `specrule verify <id>`, `specrule probe <id>`, `specrule review <id>`, and `specrule archive <id>` run
- **THEN** RED-to-GREEN conservation, traceability, contract integrity, and probe receipts all validate and the change archives cleanly with updated `spec-index.json` contract baselines

#### Scenario [S2]: Tampered RED assertions, shrunk living contracts, missing boundaries, or missing strict probes fail closed
- **GIVEN** an attempt to weaken a RED test block, shrink a bound historical contract test, close a `parsing-boundary` quick change without negative tests, or pass a `strict` subagent review without running `specrule probe`
- **WHEN** the corresponding CLI gate executes
- **THEN** the engine deterministically blocks with `RED_RECEIPT_INVALID`, `CONTRACT_TEST_SHRINK`, `QUICK_BOUNDARY_CHECK_REQUIRED` (exit `2`), or `PROBE_EVIDENCE_REQUIRED`

### Requirement: Single-Command Finish, Hard/Soft STRICT Purity Escape, Multi-Language Probes, and Duplicate Scenario Guard
SpecRule SHALL provide single-command `specrule finish <id>` (delegating `quick` to `verify --close`; enforcing full-mode TDD RED conservation unless explicitly waived via `--allow-no-red "<reason>"`; pre-checking pending `tasks.md` items before recording review PASS; auto-reviewing with `SECOND_PASS: skipped (0 findings)` and archiving clean `light`/`standard` changes; and gating `strict` changes on a matching `codeFingerprint` + `specHash` passing probe or adjudicated `spec-gap`), support `specrule abandon <id> --reason "<text>"` for stale changes, separate hard security paths from soft billing/payment paths with purity escape in `review-planner.ts` (filtering `^specrule/` from `untrackedFiles`), enforce CLI probe bounds (`<=1` file, `<=4` cases, `<=12` assertions, `<=150` effective non-blank/non-comment code lines, 60s timeout, max 2 attempts, JS/TS/Python/Go prod-import detection, ignoring prose brackets like `[BOM]`), require at least one explicit `[Sn]` scenario on `quick --close`, and reject duplicate explicit `[Sn]` scenario IDs within the same spec file (`DUPLICATE_SCENARIO_ID`).

#### Scenario [V51]: Single-command finish, hard/soft STRICT purity escape, and stale-change abandonment
- **GIVEN** a repository with pure in-memory billing code, async authenticated payment code, and clean `quick` / `standard` / stale changes
- **WHEN** `computeReviewPlan`, `specrule finish`, and `specrule abandon` execute
- **THEN** pure in-memory billing routes to `standard` while async authenticated payment escalates to `strict`, clean `quick`/`standard` changes close in one `finish` command, and stale changes move cleanly under `specrule/changes/abandoned/`

#### Scenario [V52]: Full-mode RED conservation, tasks pre-check, strict specHash/spec-gap, and multi-language probe caps
- **GIVEN** full-mode changes with missing/tampered RED receipts, unchecked `tasks.md`, post-probe spec edits, adjudicated `spec-gap` probes, and JS/TS/Python/Go probes containing prose brackets or comments
- **WHEN** `specrule finish` and `runChangeProbes` execute
- **THEN** missing or tampered RED receipts block with exit `2` unless waived via `--allow-no-red`, incomplete `tasks.md` blocks before recording PASS review, passing `strict` probes enforce `specHash` while `spec-gap` adjudication remains valid after spec clarification, and probes ignore `[BOM]` while counting non-blank/non-comment code lines and supporting Python/Go imports

#### Scenario [V53]: Duplicate scenario ID blocking and specrule untracked-file filtering
- **GIVEN** a `full` or `quick` change spec reusing `[S1]`/`[S2]` in the same file, or an untracked probe under `specrule/changes/<id>/.probes/`
- **WHEN** `validateChange`, `specrule finish`, and `computeReviewPlan` execute
- **THEN** same-file duplicate scenario IDs fail validation with `DUPLICATE_SCENARIO_ID` (while separate capability files remain independent), and `specrule/` internal paths are excluded from `untrackedFiles` and `.review-brief.md`

### Requirement: Verification Trust Display, Safe Config Normalization, Accurate Fingerprinting, and Finish/Hook Consistency
`specrule finish` SHALL display repository verification commands before interactive trust prompts (catching store errors with exit code 3), persist `--allow-no-red` waivers only after non-RED gates pass and only when RED is not already valid, honor `workflow.requireTdd: false`, and propagate hang exit codes `124`/`125`. Config detection SHALL emit `bun run <script>` for Bun repos and strip non-array `riskGlobs`/`quickForbiddenPaths`. Fingerprinting SHALL hash quick-mode top-level `spec.md`, guard disk cache against same-millisecond same-size mutations and space-padded paths, and `session-start.mjs` SHALL scan all changes for `STALE_CHANGE` before truncating display.

#### Scenario [H9]: `finish` 交互式授信前必须打印待执行命令并在信任存储失败时返回 exit 3，且尊重 `requireTdd: false` 与超时退出码 124/125
- **GIVEN** 配置了验证命令或将 `workflow.requireTdd` 设为 `false` 的活跃变更
- **WHEN** 执行 `specrule finish` 触发授信失败、配置了 `requireTdd: false` 无 RED 回执、或验证命令触发 `idle_timeout` / `max_timeout`
- **THEN** 交互授信逻辑复用明文命令展示且异常返回 exit 3，`requireTdd: false` 不拦截 `RED_RECEIPT_REQUIRED`，超时分别透传退出码 `124` 与 `125`

#### Scenario [H10]: `--allow-no-red` 在前置门禁失败时绝不提前落盘，且有效 RED 回执下不附带旧豁免
- **GIVEN** 存在未完成 `tasks.md` 的 full 模式变更（未记录 RED）
- **WHEN** 首次运行 `specrule finish <id> --allow-no-red "legacy"` 因 `TASKS_INCOMPLETE` 失败退出后，勾选完任务再不带 `--allow-no-red` 运行 `specrule finish <id>`
- **THEN** 第二次执行仍被 `RED_RECEIPT_REQUIRED`（exit 2）拦截，不会因前次失败调用留下永久豁免；若已记录有效 RED 则结果中不再追加 `[RED waived]`

#### Scenario [H11]: Bun 项目自动探测必须生成 `bun run <script>` 以避免命中 Bun 内建命令
- **GIVEN** 包含 `bun.lock` 与 `package.json`（含 `scripts.test`、`scripts.lint`、`scripts.build`）的项目目录
- **WHEN** 调用 `detectProjectVerificationCommands`
- **THEN** 返回 `bun run test`、`bun run lint`、`bun run build`，绝不返回会绕过 `package.json` 的 `bun test` 或 `bun build`

#### Scenario [H12]: `workflow.riskGlobs` 与 `workflow.quickForbiddenPaths` 传入非法非数组值时必须剔除不透传
- **GIVEN** `specrule/config.yaml` 中误将 `riskGlobs` 或 `quickForbiddenPaths` 写成单个字符串（如 `"src/**"`）
- **WHEN** 调用 `loadConfig` / `createDefaultConfig`
- **THEN** 返回配置对象中不存在字符串类型的 `riskGlobs` 或 `quickForbiddenPaths` 字段，避免下游 `.some()`/`.map()` 抛 `TypeError`

#### Scenario [H13]: `computeArtifactsFingerprint` 必须纳入 `quick` 模式顶层 `spec.md`
- **GIVEN** 包含顶层 `specrule/changes/<id>/spec.md` 的 `quick` 模式变更
- **WHEN** 修改该 `spec.md` 内容前后分别调用 `computeArtifactsFingerprint`
- **THEN** 两次返回的 16 位十六进制产物指纹必须不同

#### Scenario [H14]: 工作区指纹缓存必须防范同毫秒同长度改写、保留空格文件名并按平台区分大小写键
- **GIVEN** 启用磁盘缓存的工作区文件（含首尾空格文件名或在同 1 秒内以相同字节长度改写内容如 `aaaa` -> `bbbb`）
- **WHEN** 连续调用 `computeWorkspaceFingerprint`（`useDiskCache: true`）
- **THEN** 同长度即时改写后指纹必然变化（绝不命中过期缓存），且首尾含空格文件名不被 `.trim()` 截断；Linux 环境下不同大小写路径映射不同缓存文件键

#### Scenario [H15]: `hooks/session-start.mjs` 在超过 10 个活跃变更时必须全量检出过期变更（`STALE_CHANGE`）
- **GIVEN** 工作区存在 12 个活跃变更，且按字典序排在第 12 位的变更 `updatedAt` 距今超过 60 分钟
- **WHEN** 执行 `hooks/session-start.mjs --plain`
- **THEN** 输出仍包含 `STALE_CHANGE detected` 并列出第 12 个过期变更名称，同时活跃列表展示保持截断上限并提示 `(+2 more)`

#### Scenario [H16]: `buildChineseNextHint` 覆盖 `explore` 阶段不误导至归档，`finish` 在 `zh-CN` 下保留机器错误码并输出一致提示
- **GIVEN** 处于 `explore` 阶段的 `ChangeSummary`
- **WHEN** 调用 `renderFlowBanner(summary, 'zh-CN')`
- **THEN** 中文下一步提示明确引导探索与需求对齐，绝不误落入 `archive` 分支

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

### Requirement: Isolated Git Worktree Lifecycle and Static Write-Set Conflict Prevention for Parallel Subagents
SpecRule SHALL expose a single aggregated `specrule worktree <create|list|status|merge|remove>` CLI command alongside `specrule new --touch <globs>` (persisted as `touchGlobs` in `.specrule.yaml`) and optional `tasks.md` `[files: ...]` slice annotations. Before spawning parallel worktrees or merging branches, SpecRule SHALL statically reject overlapping write sets across active changes or parallel slices (`WORKTREE_WRITE_SET_CONFLICT`), reject unsafe branch/slice names or dirty worktree removals without `--force`, and safely abort conflicted merges without leaving the primary working tree corrupted.

#### Scenario [W1]: `specrule new --touch` 与 `tasks.md [files:]` 静态拦截并发写集交集冲突
- **GIVEN** 活跃变更 `chg-a` 声明了 `--touch "src/auth/**"`，或单个变更的 `tasks.md` 中两条并行任务分别标注了重叠写集 `[files: src/auth/jwt.ts]` 与 `[files: src/auth/**]`
- **WHEN** 创建第二个变更 `chg-b --touch "src/auth/jwt.ts"` 或运行 `specrule worktree status` / `create` 进行写集静态预检
- **THEN** 系统检出写集冲突并抛出 `WORKTREE_WRITE_SET_CONFLICT`（非零退出码），明确指出冲突文件模式与所属变更/分片；无交集写集（如 `src/auth/**` vs `src/billing/**`）则干净放行

#### Scenario [W2]: `specrule worktree create` 安全创建隔离工作树并写入 `.specrule.yaml`，拒绝非法参数与越界路径
- **GIVEN** 已初始化的 Git 仓库与活跃变更 `feat-wt`
- **WHEN** 执行 `specrule worktree create feat-wt`（正向）以及尝试传入含路径穿越或非法字符的分片名 `../evil`（负向）
- **THEN** 正向在安全兄弟目录创建独立 Git worktree 与 `specrule/feat-wt` 分支并将路径/分支记录在 `.specrule.yaml`；负向立即拒绝并报错不执行 git 写操作

#### Scenario [W3]: `specrule worktree list` 与 `status` 汇报工作树状态、脏文件数与写集越界告警
- **GIVEN** 绑定了 `touchGlobs: ["src/billing/**"]` 的独立工作树变更 `feat-wt`
- **WHEN** 在该工作树中修改声明范围内的 `src/billing/calc.ts` 与越界文件 `src/auth/login.ts`，并运行 `specrule worktree status feat-wt --json`
- **THEN** 输出准确列出分支、路径、未提交变更状态，并明确标出越界文件 `src/auth/login.ts`（`outOfBoundsFiles`）

#### Scenario [W4]: `specrule worktree merge` 干净合入已提交分支并在合并冲突时原子回滚保护主工作区
- **GIVEN** 隔离工作树内已有提交的变更分支（正向无冲突场景与负向同文件同冲突场景）
- **WHEN** 执行 `specrule worktree merge feat-wt`（无冲突时可配 `--clean` 顺带清理工作树）以及在存在未提交脏改动或合并冲突时执行 merge
- **THEN** 脏工作树直接拒绝合并；干净无冲突分支成功合入主分支；发生合并冲突时自动 `git merge --abort` 保持主工作区干净并返回非零退出码

#### Scenario [W5]: `specrule worktree remove` 拒绝误删脏工作树（除非 `--force`），且零额外 `.specrule/` 根目录污染
- **GIVEN** 存在未提交修改的隔离工作树
- **WHEN** 不带 `--force` 运行 `specrule worktree remove feat-wt`（负向），随后带 `--force` 运行移除（正向）
- **THEN** 不带 `--force` 时报错拒绝删除并完整保留未提交修改；带 `--force` 时干净移除工作树并清空 `.specrule.yaml` 的 worktree 字段，且仓库根绝不产生 `.specrule/` 目录

### Requirement: Post-Merge Worktree Review Baseline, Diff-to-Test Fidelity, and Stale Slice Metadata Pruning
Whenever `specrule worktree merge` merges a change or slice branch into the primary branch, SpecRule SHALL persist the exact merge commit pair (`{ baseSha, mergeSha, branch, slice?, mergedAt }`) in `.specrule.yaml` (`mergedCommits`) and preserve it across `--clean`. `computeReviewPlan`, `buildReviewBrief`, `computeDiffToTestAudit`, and `updateSpecIndex` SHALL combine uncommitted workspace changes with the recorded `mergedCommits` diffs (strictly isolated from unrelated commits on the primary branch) so `STRICT` risk tiers, Diff-to-Test coverage, and `spec-index.json` path/contract bindings can never be silently downgraded or dropped after `worktree merge --clean`. Additionally, `merge --clean` and `remove` SHALL reconcile `.specrule.yaml` and prune any stale `worktreeSlices` entries whose worktree directory and local branch no longer exist.

#### Scenario [M1]: 高危 `src/auth/` 路径经 `worktree merge --clean` 合入后仍严格触发 `STRICT` 审查定级（防门禁绕过）
- **GIVEN** 活跃变更在隔离 worktree 中新增或修改 `src/auth/jwt.ts` 并提交，随后通过 `specrule worktree merge <id> --clean` 合入主分支（主分支 `git diff HEAD` 为空）
- **WHEN** 运行 `computeReviewPlan` / `specrule review <id> --plan --json` 与 `buildReviewBrief`
- **THEN** `.specrule.yaml` 保留了本次合并的 `mergedCommits` 记录，`computedTier` 仍为 `strict`（绝不降级为 `light`），`productionFiles` 包含 `src/auth/jwt.ts` 且 `.review-brief.md` 含其生产 diff

#### Scenario [M2]: 多 `--slice` 合并精准汇总各分片改动并隔离主分支上的无关提交，同时完整绑定 `spec-index.json` 与 Diff-to-Test
- **GIVEN** 变更通过 `--slice a` 与 `--slice b` 分别提交 `src/mod-a/a.ts`+`tests/a.test.ts` 与 `src/mod-b/b.ts`+`tests/b.test.ts`，期间主分支另有一笔无关提交修改 `src/auth/unrelated.ts`
- **WHEN** 两个分片均执行 `worktree merge --clean` 后运行 `computeReviewPlan`、`computeDiffToTestAudit` 与 `updateSpecIndex`
- **THEN** 审查计划、Diff-to-Test 与 `spec-index.json` 精准涵盖 `src/mod-a/a.ts`、`src/mod-b/b.ts` 及其测试基线，绝不将无关提交 `src/auth/unrelated.ts` 混入本变更（不会误升 `STRICT`）

#### Scenario [M3]: 依次合入多 `--slice` 时自动剪枝已清理分片，旧分支不会复活失效 `worktreeSlices` 条目
- **GIVEN** 变更先创建 `--slice s1`、将 `.specrule.yaml` 提交至主分支，再创建 `--slice s2`（其分支历史含 `s1` 记录），随后依次 `merge --slice s1 --clean` 与 `merge --slice s2 --clean`
- **WHEN** 两个分片全部清理合并完毕后读取 `.specrule.yaml`
- **THEN** `worktreeSlices` 已被完全清空（不再残留已删除的 `s1`），而 `mergedCommits` 完整保留 `s1` 与 `s2` 两条合并区间

#### Scenario [M4]: 损坏或指向不存在对象的 `mergedCommits` 条目安全忽略（负向容错），且 `specrule-worktree` 技能注明单人小改不强拆 worktree
- **GIVEN** `.specrule.yaml` 中混入非法 SHA 格式（如 `--inject`）或不存在提交对象的 `mergedCommits` 条目
- **WHEN** 运行 `computeReviewPlan`、`computeDiffToTestAudit` 与 `updateSpecIndex`
- **THEN** 非法条目被静默过滤拒绝传参给 Git（零命令注入、零崩溃），同时 `skills/specrule-worktree/SKILL.md` 明确说明仅在并行子代理或高危长分支时使用 worktree

### Requirement: Lightweight Polyglot Probe Mounting and Python unittest Fallback
`specrule probe` SHALL automatically fall back to Python's stdlib `unittest` using an `importlib.util.spec_from_file_location` loader (`python -B -c ... -- <abs-paths>`, registering unique `sr_probe_<i>` module names in `sys.modules`, `shell: false`, zero `__pycache__`) when running `.py` probes without `pytest` or when `verification.testCommand` prefers `unittest`, supporting valid `.py` probe filenames containing dots or hyphens and returning exit code `5` on 0 discovered tests and `2` on syntax/load errors. Static probe tag audits SHALL tokenize identifier words across snake_case and CamelCase so `test_Invariant_*`, `TestInvariant*`, and declared `test_s1_*` match while still failing closed (`PROBE_TAG_UNSPECIFIED`) on `invariants`, `InvariantX`, untagged cases, or undeclared `[S99]` tags. CLI probe guidance SHALL emit language-appropriate probe filenames via `probeFileHint`. For multi-slice worktree execution, `recordRedReceipt` SHALL identify registered slice worktrees by comparing the canonical `realpathSync.native` of the current linked worktree top-level against `worktreeSlices[*].worktree` in the primary worktree's `.specrule.yaml` (blocking both named slice branches and detached HEAD inside slice worktrees, including monorepo subdirectories, while never blocking the primary worktree or ordinary developer git worktrees). Command trust keys in `normalizeRepoKey` SHALL canonicalize paths via `fs.realpathSync.native` (lowercasing on `win32` only) so case-insensitive macOS APFS volumes align to true on-disk casing without ever collapsing distinct repositories on case-sensitive volumes.

#### Scenario [H1]: `recordRedReceipt` 通过主工作树 `worktreeSlices` realpath 精确拦阻切片工作树（含 detached HEAD 与 Monorepo 子目录），同时对主工作树和普通开发者工作树零误伤
- **GIVEN** 含已登记切片工作树（`worktree create <id> --slice mod-a`）、切片内 `git checkout --detach` 状态、普通开发者 linked worktree（`feature/dev`）以及主仓库的 Git 仓库
- **WHEN** 分别在切片分支、切片 detached HEAD、普通开发者 worktree 与主仓库调用 `specrule verify <id> --red`
- **THEN** 切片分支与切片 detached HEAD 均 fail-closed 抛出 `RED_RECEIPT_INVALID` 指回主分支；普通开发者 worktree 与主仓库（含任意分支名）均正常允许录制 RED

#### Scenario [H2]: `normalizeRepoKey` 使用 `fs.realpathSync.native` 对齐大小写不敏感卷与符号链接路径，且在大小写敏感卷上严格隔离不同仓库信任键
- **GIVEN** 含混合大小写目录（`MixedCaseRepo`）及其符号链接的仓库，在大小写不敏感卷上以不同大小写访问、在大小写敏感卷上并存大小写不同同名目录
- **WHEN** 调用 `normalizeRepoKey`、`trustVerificationCommands` 与 `isCommandSetTrusted`
- **THEN** 内部调用 `fs.realpathSync.native`；符号链接与真实路径归一为同一信任键；大小写不敏感卷上不同大小写访问命中同一磁盘规范键（非 `win32` 不盲目全小写）；大小写敏感卷上两目录信任键严格分离不碰撞

### Requirement: Monorepo Subdirectory Git Path Normalization and Lifecycle Closure
系统 MUST 在同根 Monorepo 子目录（`projectRoot` 为 Git 仓库根目录下的子包目录，如 `packages/ledger/`）中通过统一 Git 上下文与 NUL 分隔（`-z`）解析器对齐仓根相对路径与子项目相对路径，确保 Worktree 多切片顺序合并、审查简报与风险分级、Diff-to-Test 审计、TDD RED 快照与主元数据守卫以及 `spec-index.json` 活规范契约绑定全链路准确闭环。

#### Scenario [M1]: Monorepo 子目录顺序合并多切片且精确拦截越界修改
- **GIVEN** 在同根 Monorepo 子目录 `packages/ledger/` 中创建同一变更的两个互不重叠切片工作树（`s1` 与 `s2`），且工作树内修改了各自声明的 `touchGlobs`
- **WHEN** 连续执行 `mergeChangeWorktree(..., { slice: 's1', clean: true })` 与 `mergeChangeWorktree(..., { slice: 's2', clean: true })`（中间不做任何额外 git commit）
- **THEN** 主工作树对 `packages/ledger/specrule/` 下的 `.specrule.yaml` 更新不误报阻塞脏文件，两次合并均成功；若切片修改了子目录内越界文件或同级包越界文件，`getChangeWorktreeStatus` 与合并守卫仍拒绝并抛出 `WORKTREE_WRITE_SET_CONFLICT`

#### Scenario [M2]: Monorepo 审查简报过滤子目录 specrule 元数据、保留合法 `src/dist` 且继续审计同级包风险
- **GIVEN** 在 `packages/ledger/` 中存在已合并与未提交改动，包含 `packages/ledger/specrule/changes/<id>/.specrule.yaml`、`packages/ledger/src/dist/helper.ts`、`packages/ledger/dist/bundle.js` 及同级包高风险文件 `packages/other/src/auth.ts`
- **WHEN** 执行 `computeReviewPlan` 与 `buildReviewBrief`
- **THEN** `productionFiles` 与 `.review-brief.md` 绝不包含 `.specrule.yaml` 或 `dist/bundle.js`，合法生产文件 `src/dist/helper.ts` 被保留为生产文件，且同级包 `packages/other/src/auth.ts` 仍被纳入审查并触发 `strict` 风险分级

#### Scenario [M3]: Monorepo Diff-to-Test 准确处理合并、未提交、重命名与非 ASCII 测试文件
- **GIVEN** 在 `packages/ledger/` 中通过 `worktree merge` 合并新增测试文件，并在工作区中重命名测试文件或新增含非 ASCII 路径的测试文件，且存在测试用例删减（shrink）的负向场景
- **WHEN** 执行 `computeDiffToTestAudit`
- **THEN** 现存测试文件绝不因双前缀拼接被误报为 `DELETED`，`addedTestCases > 0` 准确统计，且重命名后用例数减少时通过原始仓根 `gitPath` 查回基线并准确检出 `shrunkTestFiles`

#### Scenario [M4]: Monorepo RED 快照精准收敛脏测试文件且联动工作树主元数据异常 fail-closed
- **GIVEN** 在 `packages/ledger/` 中已有未改动的历史测试文件 `tests/settlement.test.ts` 与新写入的失败脏测试文件 `tests/fee-engine.test.ts`；另在联动切片工作树中存在相对路径 `worktreeSlices` 或损坏的主工作树 `.specrule.yaml`
- **WHEN** 在子目录执行 `recordRedReceipt`，以及在联动工作树中针对相对 `worktree` 记录或损坏主 `.specrule.yaml` 执行 `recordRedReceipt`
- **THEN** 子目录 RED 快照仅收录脏测试 `tests/fee-engine.test.ts`（不拉入未改动的 `tests/settlement.test.ts`）；联动工作树中相对路径切片与损坏的主工作树 `.specrule.yaml` 均被拒绝并抛出 `RED_RECEIPT_INVALID`

#### Scenario [M5]: Monorepo 归档正确绑定 `contractTests`、兼容历史带前缀契约并清理僵尸 `worktreeSlices`
- **GIVEN** 在 `packages/ledger/` 中完成工作树合并与验证准备归档，且变更元数据残留目录与分支均已不存在的僵尸 `worktreeSlices`；另存在历史遗留的带子目录前缀 `packages/ledger/tests/...` 契约记录
- **WHEN** 执行 `updateSpecIndex`、`archiveChange` 与 `checkLivingContractIntegrity`
- **THEN** `spec-index.json` 的 `contractTests` 准确绑定为子项目相对路径且非空，`paths` 不含 `specrule/` 泄漏，归档后的 `.specrule.yaml` 清理僵尸切片（保留活跃切片），且 `checkLivingContractIntegrity` 对历史带前缀契约路径保持向后兼容与缩减拦截

### Requirement: Deep Monorepo Diff-Stat Filtering, Trace-Backed Contract Binding, and Committed-RED Scoping
系统 MUST 在深层 Monorepo 路径与「主分支提交 RED 测试 → 切片工作树仅改生产代码 → 归档」工作流中保持 `.review-brief.md` 零 `.specrule.yaml` 泄漏、`spec-index.json#contractTests` 非空准确绑定及已提交 RED 测试快照精准收敛。

#### Scenario [R1]: 深层 Monorepo 路径下 `.review-brief.md` 不因 `git diff --stat` 省略号截断而泄漏 `.specrule.yaml`
- **GIVEN** 在深层嵌套路径（如 `packages/ledger/specrule/changes/very-long-monorepo-change-name/.specrule.yaml`）修改了 `.specrule.yaml` 且存在生产改动
- **WHEN** 执行 `buildReviewBrief`
- **THEN** `Tracked Diff Stat` 与整份 `.review-brief.md` 均不包含 `.specrule.yaml` 或 `specrule/changes/` 噪声行

#### Scenario [R2]: 1-Pass 主分支提交 RED + 切片仅改生产代码归档后 `contractTests` 仍准确绑定
- **GIVEN** 在 `packages/ledger/` 主分支先提交带 `[S1]`/`[S2]` 标签的测试文件，再通过 Worktree 切片仅修改 `src/` 并 `merge --clean`（`git diff HEAD` 与 `mergedCommits` 均不含测试文件）
- **WHEN** 执行 `archiveChange` / `updateSpecIndex`
- **THEN** `spec-index.json` 的 `contractTests` 准确绑定带场景标签的测试文件及用例基线（非空），且不误绑定无标签的无关测试文件；若文件不存在或用例数为 0 则安全忽略不报错

#### Scenario [R3]: 已提交 RED 测试配合显式 `--test` 文件路径时 RED 快照精准收敛且非法/不存在路径安全回退
- **GIVEN** 工作树无脏测试文件（`tests/fee-committed.test.mjs` 与 `tests/settlement.test.mjs` 均已提交）
- **WHEN** 执行 `recordRedReceipt(..., { testCommand: 'node --test tests/fee-committed.test.mjs' })`；以及当命令未指定具体测试文件或包含不存在路径时
- **THEN** 显式指定存在测试文件时快照仅包含 `tests/fee-committed.test.mjs`（不拉入无关 `tests/settlement.test.mjs`）；未指定或不存在时安全回退全量测试扫描不崩溃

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

### Requirement: Lossless Quick-to-Full Escalation & Aligned Risk Classification
当 `quick` 模式变更在 `verify --close` / `finish` 中命中高危域触发 `QUICK_ESCALATION_REQUIRED`（exit 4）时，引擎 SHALL 自动以 `noTasks: true` 升级为 `full` 模式、无损迁移 quick `spec.md` 中的场景与不变量至增量规范（幂等不覆盖既有增量规范）、记录 `escalatedFromQuick` 审计元数据并输出无矛盾的确定性续接指引；同时风险分类器 SHALL 识别 `createHmac`/`timingSafeEqual`/`hmac.new`/`hmac.compare_digest` 与带边界切词的 `token`/`tokens` 域且对 `tokenizer` 零误报。

#### Scenario [S1]: quick 触发 exit 4 时无损迁移微规格、不生成空 tasks 并拒绝空白 RED 豁免
- **GIVEN** 一个 `quick` 变更已写实 `spec.md`（含 `[S1]`/`[S2]` 与 `Invariant`）且修改了高危文件
- **WHEN** 执行 `specrule verify <id> --close` 触发 exit 4，随后再调用 `upgradeChangeMode` 或带空白 `--allow-no-red` 运行 `finish`
- **THEN** 升档后不生成空 `tasks.md`、`specs/<cap>/spec.md` 保留原 `[S1]`/`[S2]` 与 `Invariant` 且再次升档不覆盖；`.specrule.yaml` 记录 `escalatedFromQuick: true`；exit 4 输出不含过时的 `specrule mode` 提示且给出明确续接路径；空白 `--allow-no-red` 被拒绝且绝不自动免除 RED

#### Scenario [S2]: 风险分类器识别加密签名与 token 域并对 tokenizer 零误报
- **GIVEN** 改动文件分别为含 `createHmac`/`timingSafeEqual` 的 `src/cache/tokenCache.ts`、含 `hmac.new` 的 Python 文件、以及纯解析器 `src/utils/tokenizer.ts`
- **WHEN** 调用 `computeReviewPlan` 计算评审层级
- **THEN** `tokenCache.ts` 与 `hmac.new` 改动均升至 `strict`，而 `src/utils/tokenizer.ts` 保持 `light`

### Requirement: Safe Unicode Capability Names
`sanitizeCapabilityName` SHALL 安全支持中文等 Unicode 能力名（`createChange` / `upgradeChangeMode`），同时对非法或高危名称抛出 `INVALID_CAPABILITY_NAME` 而绝不静默落盘到 `specs/spec.md`。

#### Scenario [S3]: 合法中文/ASCII 能力名正确建目录，非法路径穿越与保留名直接抛错
- **GIVEN** 合法输入 `计费`、`用户-认证`、`billing-core` 以及非法输入 `""`、`..`、`a/b`、`CON`、`nul.txt`、`...`、`***`
- **WHEN** 调用 `sanitizeCapabilityName` 或 `createChange(..., { capability })`
- **THEN** 合法输入生成对应 `specs/<cap>/spec.md`；全部非法输入均抛出 `INVALID_CAPABILITY_NAME`

### Requirement: Python Docstring Scenario Traceability
`scanScenarioTraceability` SHALL 识别 Python `def test_*` / `async def test_*` 函数体首条逻辑语句中的标准 docstring（`"""`/`'''`/`"`/`'` 及 `r`/`u` 前缀）所含 `[Sn]` / `@spec Sn` 标签，同时严格隔离函数体普通字符串、f-string 与相邻测试函数。

#### Scenario [S4]: 映射 Python 首语句 docstring 标签并排除函数体字符串、f-string 与多装饰器跳过测试
- **GIVEN** `.py` 测试文件含标准 docstring `[S1]`、多行签名 `async def test_*` 下的 `r"""@spec S2"""`、f-string `f"[S3]"`、函数体第二行字符串 `"[S4]"`、以及多装饰器 `@pytest.mark.skip` 下的 `[S5]`
- **WHEN** 调用 `scanScenarioTraceability`
- **THEN** `S1` 与 `S2` 成功映射，`S3` 与 `S4` 保持未映射，`S5` 标记为 `skipped`

### Requirement: Clean Uninstall Empty Ancestors, Unicode Worktree Listing & Stale Conflict Hints
`uninstallToolAdapters` SHALL 仅在受控工具目录白名单内安全向上清理空父目录（不跟随符号链接、不越过 `projectRoot`、遇用户文件即停）；`listWorktrees` SHALL 使用 `-c core.quotepath=false`；陈旧活跃变更（≥14 天）SHALL 在 `CROSS_CHANGE_CONFLICT` 与 `list` 中标注 `[STALE: Xd]` 与 `specrule abandon` 建议。

#### Scenario [S5]: 卸载清理受控空父目录、保护用户文件并正确列出 core.quotepath=true 下的中文 worktree
- **GIVEN** 已执行 `--local` 初始化的仓库及含中文目录且 `core.quotepath=true` 的 worktree
- **WHEN** 运行 `uninstallToolAdapters(..., { purgeSpecs: true })`（含无用户文件与有 `.claude/custom.txt` 两种场景）及 `listWorktrees`
- **THEN** 无用户文件时 `.claude/commands` 与 `.claude` 被完整清理，有 `.claude/custom.txt` 时完好保留；`listWorktrees` 返回未转义的中文路径

#### Scenario [S6]: 陈旧冲突变更标注 STALE 天数与 abandon 命令且不改变退出码
- **GIVEN** 存在更新时间超过 14 天且修改同一 Requirement 的活跃变更 `old-stale`
- **WHEN** 校验冲突变更或运行 `specrule list`
- **THEN** 告警与列表标注 `[STALE: Xd]` 与 `specrule abandon old-stale --reason "..."`，不自动删除目录且不破坏原退出码语义

### Requirement: Full-Gate Zero-Side-Effect Post-Review Refresh
`verify --refresh-review` 与 `refreshReviewAfterImportantFix` SHALL 将审查快照升级为 `version: 2`（绑定 8 语言 `countTestCases`、`artifactsFingerprint`、`livingSpecsHash` 及 `redReceipt` 哈希），拒绝旧版 `version < 2` 快照，在一次原子落盘前强制校验规格/活规范未篡改、场景 100% 追溯、RED 回执未删除且守恒有效，并在任一门禁拒绝时保证 `.specrule.yaml`、`.reviewed-snapshot.json` 与 `spec-index.json` 逐字节不变。

#### Scenario [S1]: 拒绝审后篡改规格/活规范、新增未映射场景及删除非 JS 测试或 RED 回执，且允许合法 tasks.md 勾选与有界热修
- **GIVEN** 一个已通过 `standard` 审查并记录 `version: 2` 快照的 Python 变更
- **WHEN** 审后分别尝试 ① 修改 delta `spec.md` 削弱 `Invariant`、② 修改 `specrule/specs/` 活规范、③ 新增未映射 `[S9]`、④ 删除 Python 测试函数 `def test_*`、⑤ 删除 `.red-receipt.json`、⑥ 对旧 `version: 1` 快照调用 `--refresh-review`；以及 ⑦ 仅勾选 `tasks.md` 并做 <=40 行合法热修
- **THEN** 攻击 ①–⑥ 全部被拒绝（`REVIEW_REFRESH_DENIED`）且 `.specrule.yaml`、`.reviewed-snapshot.json` 与 `spec-index.json` 逐字节保持不变；合法场景 ⑦ 成功刷新并二次刷新被拒绝

### Requirement: Real-Time Symlink-Safe Bounded PreToolUse Hook
`hooks/pre-tool-guard.mjs` SHALL 向上定位仓库根并直接以 `specrule/config.yaml` 为 `guardMode` 实时真源，通过最深已存在祖先 `realpathSync.native` 归一化目标路径（防止 `docs/./plans/`、symlink/junction 绕过且不误拦仓库外路径），并在 stdin 超过 2MB 时于 `block` 模式下显式 fail-closed 提示、于 `warn` 模式下安全告警不崩溃。

#### Scenario [S2]: 实时生效 block 模式、阻断路径归一化/junction 绕过与超限 stdin，同时放行仓库外路径与支持子目录 cwd
- **GIVEN** 刚将 `specrule/config.yaml` 改为 `guardMode: block`（与 `protocol.json` 同时间戳）的仓库，以及子目录 `cwd`、仓库外 `docs/plans/x.md`、规范化变体 `docs/./plans/a.md` / `docs/x/../plans/a.md`、指向 `docs/plans` 的目录符号链接/junction、与 >2MB 超大 stdin
- **WHEN** 分别调用 `hooks/pre-tool-guard.mjs`
- **THEN** 实时按 `block` 拦截仓库内全部冲突路径变体与 junction（含子目录 `cwd` 场景），对 >2MB stdin 在 `block` 模式显式 fail-closed（带清晰 stderr 说明）且 `warn` 模式退出 0，仓库外 `docs/plans/x.md` 放行不误拦

### Requirement: 探针执行信任边界与升级防覆盖
`src/commands/probe.ts` 与 `src/core/probe-runner.ts` SHALL 阻止任意 `--cmd` 绕过原生探针运行器或机器信任门禁，校验 `.probes/` 文件真实落于目录内且回执双边一致，并在 `--promote` 时以原子预检防止覆盖已有用户测试文件或发生符号链接越界。

#### Scenario [S1]: 原生语言禁用临时 --cmd 且编译型 --cmd 受非 TTY 信任锁约束
- **GIVEN** 一个存在失败探针用例的 JS/TS 或 Python 变更，以及一个配置了编译型探针的变更
- **WHEN** 在非交互终端下执行 `specrule probe <id> --cmd 'node -e "process.exit(0)"'`（无论是否附带 `--trust`），或删除 `.probes/receipt.json` 后提交 STRICT 审查
- **THEN** 原生语言直接返回非零并报 `PROBE_INVALID`；未预先受信任的编译型 `--cmd` 返回退出码 3 并报 `VERIFY_COMMANDS_UNTRUSTED`；缺失或篡改 `.probes/receipt.json` 时审查报 `PROBE_EVIDENCE_REQUIRED`

#### Scenario [S6]: probe --promote 拒绝覆盖不同内容的用户测试并拦截符号链接与冲突
- **GIVEN** 目标目录 `tests/` 下已存在不同内容的同名文件、大小写冲突文件或符号链接
- **WHEN** 执行 `specrule probe <id> --promote`
- **THEN** 预检阶段全部 fail-closed 抛出 `PROBE_INVALID` 且零部分写入、保留用户原始文件分毫不损；若目标普通文件内容完全一致则幂等成功

### Requirement: STRICT 审查门禁防降级与归档地板复验
`src/commands/review.ts` 与 `src/core/change-manager.ts` SHALL 封闭 `strict` 层的全部审查绕过通道（含 `reviewer=host` 豁免、`riskFloor=strict` 降至 `light`、非 TTY 自主降级与 `--allow-degraded`、中文阻断词 `--defer` 与含增量规范时的 `--skip-specs`），并在归档前重新校验严格层地板与显式审计 `--force`。

#### Scenario [S2]: 拦截 STRICT 的 host 绕过、非 TTY 降级与归档元数据篡改
- **GIVEN** 一个命中 `src/auth/`（`riskFloor === 'strict'`）的变更
- **WHEN** 尝试 `--tier strict --reviewer host`、或 `--tier light --override-tier "..."`、或在非 TTY 尝试 `--tier standard --override-tier "..."` / `--allow-degraded`、或手改 `.specrule.yaml` 后执行 `specrule archive`
- **THEN** 审查与归档均 fail-closed 拦截（分别报 `REVIEW_DEGRADED_BLOCKED` / `REVIEW_TIER_DOWNGRADE` / `PROBE_EVIDENCE_REQUIRED`），仅在合法盲测探针通过后放行；`--force` 归档写入显式审计标记与告警

#### Scenario [S7]: 拦截中英文阻断词延迟项并豁免否定句，同时阻断含增量规范的 --skip-specs
- **GIVEN** 审查 `--defer` 包含中文阻断词（如「严重」「阻断」「高危」「安全漏洞」）或英文阻断词（`CRITICAL`/`BLOCKING`/`Sev-1`），以及包含否定前缀（如「无严重问题」「非阻断」「non-blocking」）的普通记录；另有一个含 `specs/*/spec.md` 的变更尝试 `archive --skip-specs`
- **WHEN** 执行 `specrule review` 与 `specrule archive`
- **THEN** 真实阻断词被 `REVIEW_DEFER_BLOCKING` 拦截，否定句正常放行；存在增量规范文件且无 `--force` 时 `archive --skip-specs` 被 `ARCHIVE_SKIP_SPECS_BLOCKED` 拦截

### Requirement: Markdown 围栏代码块与托管块安全解析
`src/core/markdown-fence.ts`、`src/core/spec-parser.ts`、`src/core/delta-merger.ts`、`src/core/traceability.ts`、`src/core/spec-index.ts`、`src/core/validator.ts`、`src/core/managed-block.ts` 与 `hooks/session-start.mjs` SHALL 确保围栏代码块内示例绝不劫持规范/护栏解析，托管块更新与卸载绝不丢失用户正文，且会话启动钩子在子目录、Junction 与同 mtime 配置编辑下始终准确生效。

#### Scenario [S3]: 围栏代码块内假需求、假不变量、假 REMOVED 与假 forbid 指令全部失效
- **GIVEN** 规范文件在反引号（3/4 反引号）、波浪线（`~~~`）、列表/引用内嵌围栏或未闭合围栏中包含假 `### Requirement:`、`#### Scenario [S99]:`、`### Invariant:`、`## REMOVED Requirements` 与 `<!-- specrule-forbid: ... -->`
- **WHEN** 运行活规范解析、增量合并、不变量提取、护栏校验与规范校验
- **THEN** 围栏内假指令全部被忽略且正文示例代码与真实行号保持原样；未闭合围栏触发 `SPEC_UNCLOSED_FENCE` 报错

#### Scenario [S4]: managed-block 在未闭合标记、重复块、行内标记与 CRLF/BOM 下零数据丢失
- **GIVEN** 用户规则文件包含未闭合 `<!-- SPECRULE:START -->` 及其后用户正文、多个重复受管块夹带中间用户正文、行内/围栏内假标记或 CRLF/UTF-8 BOM
- **WHEN** 连续执行 `upsertManagedBlockFile` 与 `removeManagedBlockFile`
- **THEN** 用户所有非受管正文（块前、块间、块后及未闭合标记后正文）字节零丢失，重复受管块被彻底清理且保留原 BOM/EOL

#### Scenario [S5]: session-start 支持子目录/Junction 根定位、实时配置白名单与围栏安全回退
- **GIVEN** 在 Monorepo 子目录或 Windows Junction 目录中启动 `hooks/session-start.mjs`，或以与 `protocol.json` 相同 mtime 修改 `config.yaml` 语言，或损坏 `spec-index.json` / 注入 block scalar 配置
- **WHEN** 执行 `hooks/session-start.mjs`
- **THEN** 均能准确向上定位仓库根并输出真实活规范不变量，实时反映最新合法语言配置，拒绝 block scalar/非白名单注入，并在回退扫描活规范时跳过围栏内假不变量

### Requirement: CLI Verification Override Governance & Unified Trust Gate
`specrule verify`（含 `--red` 与 `--close`）与 `specrule finish` MUST 在任何子进程执行前完成配置覆盖合法性检查与 Trust Gate 校验：非空配置命令在非 TTY 下不得被异源 `--test`/`--lint`/`--build` 静默替换，任何未受信任命令不得无 `--trust` 直接执行。

#### Scenario [S1]: 非 TTY 阻断异源 CLI 命令覆盖与未授权执行并兼容合法单文件 RED
- **GIVEN** 仓库已配置失败的 `verification.testCommand` / `lintCommand`
- **WHEN** 非 TTY 下调用 `specrule verify <id> --test "<evil>"`、`specrule finish <id> --test "<pass>"` 或附加 `--trust` 尝试覆盖配置命令
- **THEN** 命令分别以非 0 退出码硬拒绝（`VERIFY_OVERRIDE_DENIED` 或 `VERIFY_COMMANDS_UNTRUSTED`），绝不执行未受信任代码且绝不归档损坏代码；而当配置槽位为空且传 `--trust`，或 `verify --red --test "<trusted-runner> <in-repo-test-file>"` 时正常通过。

### Requirement: Unbypassable Multi-Language TDD RED-to-GREEN Conservation
`verifyRedReceiptAtGreen()` 与 `specrule verify` MUST 拦截一切削弱、短路、吞异常、变量/函数提升遮蔽、或顶层 import 替换的 RED 测试篡改行为，同时保留良性空白/注释微调与纯块尾追加断言。

#### Scenario [S2]: 阻断块内外全部 RED 篡改向量且 `verify` 零副作用硬失败
- **GIVEN** 已为失败测试记录有效的 `STRONG` RED 回执并做最小生产代码改动
- **WHEN** 篡改 RED 测试（恒真替换 `assert(1,1)`、前置 `return;`、`if (false)` / `if False:` 包裹、`try {} catch {}` / `except: pass` 吞异常、块尾 `function` 提升遮蔽、或顶层替换 `import` 绑定）后运行 `specrule verify <id>`
- **THEN** `verifyRedReceiptAtGreen()` 返回 `valid: false`，`specrule verify <id>` 以退出码 `2`（`RED_RECEIPT_INVALID`）硬失败且不写入 `evidence.md` 或 `lastVerifiedFingerprint`；而原测试块仅增注释或块尾合法追加新断言时返回 `valid: true`。

### Requirement: Symlink & Junction Containment for Adapter Installation
`installToolAdapters` 在创建目录、写入技能/命令/Hook/规则/指令/协议清单及 `.gitignore` 前 MUST 逐级校验路径无符号链接/Junction 且真实路径严格位于 `projectRoot` 内。

#### Scenario [S3]: 阻断指向仓外的符号链接或 Windows Junction 适配器写入
- **GIVEN** 仓库内 `.claude` 或 `.agents` 是指向仓库外部受害目录的符号链接或 Windows Junction
- **WHEN** 执行 `specrule init --tools claude --yes` 或 `installToolAdapters()`
- **THEN** 引擎在写入前抛出 `ADAPTER_SYMLINK_ESCAPE` 并以非 0 退出，外部受害目录保持零新增与零修改；合法仓内目录及指向仓内规范目录的 `--symlink` 技能软链正常安装。

### Requirement: Linear SQL Risk Classification Without PURITY_ESCAPE Downgrade
`computeReviewPlan()` MUST 识别 SQL DML/DDL 与原始查询执行 API 及 SQL 拼接/插值，阻止含 SQL 逻辑的支付/账单文件被 `PURITY_ESCAPE` 降级为 `standard`。

#### Scenario [S4]: 支付域 SQL 拼接升级为 `strict` 且纯内存数学保持 `standard`
- **GIVEN** 变更包含 `src/payments/checkout.ts`（含 ``SELECT * FROM accounts WHERE id=${sqlQuery}``）或纯内存四则运算文件 `src/payments/calc.ts`
- **WHEN** 调用 `computeReviewPlan()`
- **THEN** 含 SQL 拼接/DML 的 `checkout.ts` 判定为 `strict`（绝不降级），且纯内存数学 `calc.ts` 仍保持 `standard` 无误报。

### Requirement: Sanitized Config Normalization & Prototype Pollution Defense
`loadConfig()` / `createDefaultConfig()` MUST 过滤所有非法数值（如负数/NaN `staleDays`、`idleTimeoutMs`、`maxTimeoutMs`）并递归剥离 `__proto__`/`constructor`/`prototype` 键。

#### Scenario [S5]: 负值 `staleDays` 与 YAML 原型污染键不泄漏到配置对象
- **GIVEN** `specrule/config.yaml` 包含 `workflow.staleDays: -5`、`verification.idleTimeoutMs: -100`、`maxTimeoutMs: NaN` 及 `__proto__` 块
- **WHEN** 调用 `loadConfig()`
- **THEN** `config.workflow.staleDays` 为 `undefined`（绝不为 `-5`），超时回退安全默认值，且 `Object.prototype` 及返回对象无污染属性。

### Requirement: Zero-Follow Workspace & Production Fingerprinting
`computeWorkspaceFingerprint()`、`computeArtifactsFingerprint()` 与 `computeProductionTokenFingerprint()` MUST 全链路使用 `lstatSync` 禁止跟随指向仓外或循环的符号链接/Junction。

#### Scenario [S6]: 修改仓外符号链接/Junction 目标不改变工作区与生产指纹
- **GIVEN** 仓库内存在指向仓外目录的 `src/ext-link` Junction/符号链接（以及自引用循环软链）
- **WHEN** 两次调用 `computeWorkspaceFingerprint()` 与 `computeProductionTokenFingerprint()` 并在其间修改仓外文件内容
- **THEN** 不抛异常、不陷入死循环，且前后指纹完全一致（外部编辑零影响）。

### Requirement: Bounded Ancestor Symlink Check for Managed Blocks
`managed-block.ts` 的 `assertNotSymlinkTarget` MUST 仅校验目标文件相对于 `boundaryRoot`（或独立调用时的安全容器根 / Git 仓库根）之下的路径段，绝不因仓库之上的系统软链（如 macOS `/var -> /private/var`、`/tmp`）或用户工作区挂载软链误报失败，同时继续拦截仓库内任意深度的祖先符号链接或 Junction。

#### Scenario [S1]: 放行仓库之上的系统/工作区祖先软链并继续拦截仓库内深层祖先软链
- **GIVEN** 仓库位于符号链接/Junction 祖先目录（模拟 macOS `/var -> /private/var`）之下
- **WHEN** 向该仓库根目录或常规子目录调用 `upsertManagedBlockFile` / `installToolAdapters`
- **THEN** 正常成功写入；而当仓库内部任意深度（如 4 层以上 `a/b/c/d/CLAUDE.md`）存在指向仓外的软链/Junction 时仍然硬拒绝且零外部写入。

### Requirement: Trusted-Base Targeted RED Command Specialization
当仓库配置的 `verification.testCommand` 已在本地信任存储中受信任时，`specrule verify <id> --red --test <scoped>` MUST 允许无 Shell 元字符、无危险标志的安全单文件/单目标裁剪（如 `cargo test --test <ident>`、`npx vitest run <in-repo-test>`、`pytest <in-repo-test>`、`go test ./<pkg>`）免二次 `--trust` 执行且全程以 `shell: false` 防止命令注入；未信任仓库保持严格零信任拒止。

#### Scenario [S2]: 已信任配置命令支持安全定向 RED 裁剪且拦截未信任或注入变体
- **GIVEN** 仓库 `config.yaml` 中 `cargo test` 或 `npx vitest run` 已受信任
- **WHEN** 无 `--trust` 运行 `verify --red --test "cargo test --test quota_tests"` 或 `verify --red --test "npx vitest run tests/discount.test.ts"`
- **THEN** 放行并以 `shell: false` 直接执行；而对未信任仓库、或含 `;`/`&`/`%VAR%`/`--config`/`-e`/越界路径的变体一律以退出码 `3`（`VERIFY_COMMANDS_UNTRUSTED`）硬拦截。

### Requirement: Zero-False-Positive Additive Helper & Suite Tolerance in RED-to-GREEN Conservation
`verifyRedReceiptAtGreen()` MUST 在 100% 保持全部 Y1 篡改拦截能力的前提下，允许 GREEN 阶段在既有 RED 块外部新增纯兄弟辅助函数（JS/TS `function`、Rust `fn`、Go `func`、Python `def`）及不含原 RED 块且无钩子/非 `.skip/.only` 的新增 `describe`/`context`/`suite` 分组。

#### Scenario [S3]: 放行无害新增辅助函数与新 `describe` 分组且继续拦截遮蔽/包裹/钩子篡改
- **GIVEN** 已记录包含原 RED 块的 `.red-receipt.json` 并修改了生产代码
- **WHEN** 在原 RED 块保持完整不变的前提下，于块外新增不冲突的辅助函数（如 Rust `fn make_guard`、TS `function makeItem`）及纯新增 `describe('boundary', ...)` 分组
- **THEN** `verifyRedReceiptAtGreen()` 返回 `valid: true`；而若新增函数名与已导入或原块引用符号重名、包含 `assert.*=` / `before()` / `eval`、或用 `describe.skip` / `if (false)` 包裹原 RED 块，则严格返回 `valid: false`。

### Requirement: Bilingual Quick Micro-Spec Scenario Validation & STRICT Escalation Waiver Continuity
`validateChange()` MUST 准确识别中文 `#### 场景 [S1]:` 与英文 `#### Scenario [S1]:` Quick 微规格标题不再误报 `MISSING_SCENARIO`；`specrule finish` 在 `STRICT` 变更停在 `PROBE_EVIDENCE_REQUIRED` 且携带 `--allow-no-red` 时 MUST 在 `Next:` 提示中回显 `--allow-no-red "<reason>"`。

#### Scenario [S4]: 中文 Quick 微规格零 `MISSING_SCENARIO` 误报
- **GIVEN** `quick` 变更的 `spec.md` 包含 `#### 场景 [S1]: 正常` 与 `#### 场景 [S2]: 异常`
- **WHEN** 运行 `validateChange()`
- **THEN** 零 `MISSING_SCENARIO` 告警；仅当真正缺失场景标题时才发出 `MISSING_SCENARIO`。

#### Scenario [S5]: STRICT `PROBE_EVIDENCE_REQUIRED` 透传 `--allow-no-red` 后续命令提示
- **GIVEN** 从 `quick` 升级到 `full` 且命中 `STRICT` 风险的变更尚未录制 RED 也尚未跑盲探针
- **WHEN** 执行 `specrule finish <id> --allow-no-red "escalated from quick: verified"`
- **THEN** 仍以退出码 `2` 拦截并要求先跑 `specrule probe <id>`（不提前持久化豁免），同时在 `Next:` 提示中完整回显带 `--allow-no-red` 参数的复跑命令。

### Requirement: Change Baseline Anchor & Committed Diff Governance
`specrule new` MUST record the repository baseline (`baseSha`, `baseTree`, and local Git ref `refs/specrule/anchors/<change-id>`) so commits made during an active change remain fully visible to `specrule-forbid` guardrails, risk tier classification, contract-test integrity, and test suite delta computation, while failing closed (`BASELINE_TAMPERED`) whenever the anchor is tampered with or unreachable.

#### Scenario [S1]: Mid-change commits cannot bypass guardrails or STRICT tier
- **WHEN** a change is created via `specrule new`, production code violating a `specrule-forbid` rule or touching a security path is committed with `git commit` before running `specrule verify`
- **THEN** `verify` and `computeReviewPlan` MUST include the committed `baseSha..HEAD` diff (and `baseTree..HEAD` after `git commit --amend`), blocking with `GUARDRAIL_VIOLATION` and escalating to `STRICT` instead of reporting 0 changed files.

#### Scenario [S2]: Tampered or broken baseline anchor fails closed
- **WHEN** `baseSha` in `.specrule.yaml` is manually altered away from `refs/specrule/anchors/<id>` (or deleted while the ref exists, or replaced with an unreachable Git object, or drifts from `.red-receipt.json` `baseShaAtRed`)
- **THEN** `verify` / `finish` / `computeReviewPlan` MUST fail closed with `BASELINE_TAMPERED` rather than downgrading review tier or exiting 0; archiving/abandoning the change cleans up `refs/specrule/anchors/<id>` via CAS `update-ref -d`.

### Requirement: Multi-Language Assertion Counting, Pure-Java Probe Detection & Safe Java main() Extension
Assertion counting and test conservation MUST strip comments and string literals (including Rust raw strings and Java text blocks), never count `.expect(...)` method calls as assertions, recognize standard static-imported Java/JUnit assertions, allow strictly trailing calls to newly added safe `test_*` methods in Java `main()`, and detect pure-Java repos without Maven/Gradle manifests.

#### Scenario [S3]: Rust .expect() not overcounted, string-literal fake assertions ignored, and Java static assertions & pure-Java probe detection work
- **WHEN** counting assertions in Rust tests with `.expect(...)`, fake assertions inside string literals (`"assertEquals(1,1)"` / `r#"assert_eq!(1,1)"#` / `"""assertTrue(true)"""`), or Java tests calling `assertEquals(...)` / `assertThrowsIllegalArg(...)`, and probing a pure `javac` repo without `pom.xml`/`build.gradle`
- **THEN** `.expect(...)` and string-literal fakes MUST contribute 0 assertions, Java static assertions MUST be counted accurately, `detectProjectProbeLang` MUST return `'java'`, and `probeFileHint('java')` MUST return `.probes/SrProbeAdversarialTest.java`.

#### Scenario [S4]: Java main() allows only safe trailing calls to new test_* methods while rejecting tampering
- **WHEN** a pure Java test file appends a new `static void test_extra()` method and a single trailing `test_extra();` call at the end of `main(String[] args)`
- **THEN** RED→GREEN conservation MUST pass; however deleting/reordering existing `main()` calls, inserting `if (false)`/`return`/`System.exit` in `main()` or in the new test method MUST fail with `RED_RECEIPT_INVALID`.

### Requirement: Worktree Lifecycle Polish, Probe Tag Deduplication & Store Sync Alias
Worktree CLI MUST accumulate repeated `--touch` flags, support post-archive `worktree remove` cleanup, summarize all active slices in `worktree status <id>`, deduplicate `PROBE_TAG_UNSPECIFIED` entries, and expose `specrule sync --stores`.

#### Scenario [S5]: Worktree repeatable --touch, aggregated slice status, and post-archive remove
- **WHEN** creating a worktree with repeated `--touch f1 --touch f2`, querying `worktree status <id>` without `--slice`, or running `worktree remove <id> --slice a` after the change has been archived
- **THEN** both globs MUST be retained, status MUST summarize all slices (`slices` array in JSON), and post-archive `remove` MUST safely clean up clean merged worktrees/branches (still refusing dirty worktrees without `--force`).

#### Scenario [S6]: PROBE_TAG_UNSPECIFIED single-report deduplication and specrule sync --stores
- **WHEN** a probe references an undeclared tag like `[P1]` or a user runs `specrule sync --stores`
- **THEN** `[P1]` MUST be reported only once per test case in `PROBE_TAG_UNSPECIFIED`, and `specrule sync --stores` MUST sync configured read-only stores identically to `specrule update` (failing cleanly on invalid/missing stores without fallback).

### Requirement: Python Unittest Dotted-Module Target Resolution & Anti-Shadowing Whitelist
`parseSafeTargetedRedCommand` 与 `extractExplicitTestFilesFromCommand` MUST 共享同一解析函数，在严格安全围栏下支持 `python|python3|py [-B] -m unittest` 的点号模块/类/方法目标与 Windows 反斜杠文件路径。

#### Scenario: [S1] 合法 Python unittest 点号目标与别名放行并正确映射测试文件
- **WHEN** 仓内存在非软链测试文件 `tests/test_signed_auth.py`（有或无 `tests/__init__.py` 的 PEP 420 命名空间包），并执行 `python -m unittest tests.test_signed_auth -v`、`py -m unittest tests.test_signed_auth.TestAuth.test_s1`、`python3 -B -m unittest tests.test_signed_auth -f` 或 Windows 反斜杠路径 `python -m unittest tests\test_signed_auth.py`
- **THEN** `parseSafeTargetedRedCommand` 放行并返回 `shell: false` 可执行元组，且 `extractExplicitTestFilesFromCommand` 将点号目标解析映射为规范相对路径 `tests/test_signed_auth.py`。

#### Scenario: [S2:security] 非测试模块、标准库遮蔽、双下划线、软链逃逸与危险参数被硬拒
- **WHEN** 命令包含标准库/内置模块（如 `os`、`subprocess`、`http.server`、`builtins`、`antigravity`）、无 `__init__.py` 且首段非 `tests`/`test_*` 的命名空间目录（包括 `test.test_x` 遮蔽标准库 `Lib/test`）、仓内非测试生产模块（`src.auth.token`）、`__` 开头段（`tests.__init__`、`tests.test_a.__class__`）、超过 2 段尾随类/方法名、软链目录/文件逃逸、或给 `unittest` 传入 `-k`/`-c`/`--test-name-pattern=`/`-s`/`-p` 及 shell 元字符
- **THEN** `parseSafeTargetedRedCommand` 返回 `null` 拒绝放行，且 `extractExplicitTestFilesFromCommand` 返回空数组。

### Requirement: Single-File Probe Guidance Consistency & Actionable Multi-File Error
`strict` 档探针指引在 `.review-brief.md`、`protocol.ts`（同步生成 `AGENTS.md`/`CLAUDE.md`）与 `skills/specrule-review/SKILL.md` MUST 明确对齐硬限“1 个探针文件（2–4 用例、≤12 断言、≤150 行）”，且 `PROBE_TOO_LARGE` 报错 MUST 列出冲突文件名。

#### Scenario: [S3] 统一单文件探针文案与冲突文件名提示
- **WHEN** 生成 `strict` 档 `ReviewPlan`、`renderManagedInstructionBody` 及 `specrule-review/SKILL.md`，或在 `.probes/` 放置 2 个探针文件执行 `specrule probe`
- **THEN** 指引文案明确包含单文件限制（`1` file / `2-4` cases / `<=12` assertions / `<=150` lines）且不再出现易误导的 `"2-3 executable adversarial probes"` 或 `"write >=2 probes"`；多文件 `PROBE_TOO_LARGE` 报错明确列出冲突的探针文件名。

### Requirement: Pure-Java Static Test Counting & Comment-Safe Negative Assertion Coverage
`countTestCases` 与 `computeDiffToTestAudit` MUST 准确统计纯 Java 无注解零参 `void test_*()` 方法及无前缀 `assertThrows*`/`expectThrows*` 负向断言，同时避免与 JUnit `@Test` 双计或误计辅助/禁用/注释代码。

#### Scenario: [S4] 纯 Java 无注解静态测试方法与 JUnit 注解方法精确去重统计
- **WHEN** 对包含纯 Java `static void test_s1() {}`、`public static void test_s2() throws Exception {}`、`void test_s3() {}` 以及 `@Test public void test_s4() {}` 的 Java 测试文件调用 `countTestCases`
- **THEN** 每个有效测试方法精确计 1 次（`@Test` 标注的 `test_*()` 不重复双计）。

#### Scenario: [S5:edge] Java 私有/带参辅助、禁用注解与注释字符串内假方法不误计
- **WHEN** Java 测试文件包含 `private static void test_helper() {}`、`static void test_param(String x) {}`、`@Disabled static void test_off() {}`、`@Ignore void test_skip() {}` 以及注释或字符串内的 `static void test_fake() {}`
- **THEN** `countTestCases` 均不将其计入用例数。

#### Scenario: [S6:edge] 无前缀 assertThrows/expectThrows 计入负向覆盖且排除 assertDoesNotThrow 与注释
- **WHEN** `computeDiffToTestAudit` 审计包含 `assertThrowsIllegalArg(...)`、`expectThrows(...)`、`assertDoesNotThrow(...)`、注释 `// assertThrows(...)` 以及 Rust `#[should_panic]` 的测试变更
- **THEN** `assertThrows*`/`expectThrows*` 与 Rust `#[should_panic]` 正确计入 `addedNegativeAssertions`，而 `assertDoesNotThrow(...)` 与注释内的假断言不被计入。

### Requirement: Ordinary-Path Structured SQL DML & Auth Declaration Risk Escalation
`computeReviewPlan` MUST 在普通生产路径上识别去注释后的结构化 SQL DML 与鉴权/权限控制函数声明，在 `quick` 模式下触发 `exit 4` 升级，同时避免对纯 UI 辅助函数、注释 SQL 及普通英文文案误报。

#### Scenario: [S1] 普通路径鉴权声明+SQL/租户组合升 STRICT，独立 SQL DML 或鉴权声明升 STANDARD 并触发 quick exit 4
- **WHEN** `quick` 变更修改普通生产文件 `src/orders.mjs` 新增 `export function authorizeOrderAccess(user, tenantId)` 与参数化多行 `SELECT id, tenant_id FROM orders WHERE tenant_id = $1`，或仅新增参数化 SQL DML / 独立 `checkPermission(user, role)` 声明
- **THEN** 鉴权声明+SQL/租户组合定级 `strict`（原因含 `AUTH_SQL_OR_TENANT`），独立参数化 SQL DML 或带安全语境的鉴权声明定级 `standard`（原因含 `SQL_DML` 或 `AUTH_DECLARATION`），在 `quick` 模式下执行 `finish` / `verify --close` 必返回 `exit 4` 并自动升级为 `full`。

#### Scenario: [S2:edge] 纯 UI 名称、注释 SQL 与普通英文文案不误升档
- **WHEN** 生产文件仅新增纯 UI 辅助函数 `export function authorizeBanner() { return '<div>Click</div>'; }`、注释 `// SELECT id FROM orders WHERE id = 1` 或英文提示 `"Please select an option from the dropdown"`
- **THEN** `computeReviewPlan` 保持 `riskFloor: 'light'` 且不触发 `quick` 升级。

### Requirement: Monorepo Hoisted Vitest Specialization Containment
`parseTrustedBaseRedSpecialization` MUST 在 Git Monorepo 子包中向上至 `gitCtx.repoRoot` 查找提升的 `node_modules/vitest/vitest.mjs`，并校验包身份与 `canonicalRepoRoot` 严格包含，持续阻断仓外软链与同前缀兄弟目录逃逸。

#### Scenario: [S3] Monorepo 子包向上命中仓库根提升的 Vitest 并返回 shell-free 执行元组
- **WHEN** Git 仓根存在 `<repoRoot>/node_modules/vitest/vitest.mjs`（及其 `package.json` `name === "vitest"`），子包 `packages/billing` 已信任 `npx vitest run` 并执行 `npx vitest run tests/invoice.test.ts`
- **THEN** `parseTrustedBaseRedSpecialization` 向上解析到仓库根 `vitest.mjs` 并返回 `{ exe: process.execPath, args: [vitestReal, 'run', 'tests/invoice.test.ts'] }`。

#### Scenario: [S4:security] 仓外软链、同前缀兄弟目录（/repo-evil）、伪造 package.json 与非 Git 父目录一律拒绝
- **WHEN** `vitest.mjs` 软链指向仓外或同前缀兄弟目录 `/repo-evil`，或其相邻 `package.json` 的 `name` 不为 `"vitest"`，或在非 Git 目录中仅父目录存在 `node_modules/vitest`
- **THEN** `parseTrustedBaseRedSpecialization` 返回 `null`（绝不放行未受信任执行）。

### Requirement: Git-Bounded Subdirectory SpecRule Root Discovery
非 `init`/`uninstall`/`tools` 命令在未显式传入 `options.cwd` 时 MUST 在当前 Git 仓库边界内自动向上定位最近的非软链 `specrule/config.yaml`，并仅向 `stderr` 输出一次根目录提示以保持 `--json` `stdout` 纯净。

#### Scenario: [S5] Git 仓内子目录与 Monorepo 子包内嵌目录自动定位最近根且不污染 JSON 输出
- **WHEN** 在已初始化仓库的 `specrule/changes/<id>/` 或 Monorepo 子包 `packages/billing/src/` 子目录运行 `specrule status --json` 或 `specrule validate`
- **THEN** 命令自动定位到最近的 `specrule/config.yaml` 所在目录并成功执行，`stdout` 保持合法纯 JSON，向上解析提示仅输出至 `stderr`。

#### Scenario: [S6:security] 非 Git 目录、Monorepo 未初始化兄弟包、软链 specrule 及 init 命令绝不上溯
- **WHEN** 在非 Git 目录（即使父目录存在 `specrule/config.yaml`）、Monorepo 兄弟包 `packages/other/`（上层至 `.git` 根均无 `specrule/config.yaml`）、软链 `specrule/config.yaml`，或执行 `specrule init` / 显式传入 `options.cwd` 时
- **THEN** 绝不越界向上解析，`packages/other/` 仍报告未初始化，`init` 严格在当前目录执行。

### Requirement: Rust Negative Assertion Coverage in Diff-to-Test Audit
`computeDiffToTestAudit` MUST 精准统计 Rust `#[should_panic(expected = "...")]`（含带空格与字符串内含 `)` 变体）、`assert!(...is_err())`、`.unwrap_err()`、`.expect_err()` 与 `matches!(..., Err(...))`，同时不误计 `assert!(r.is_ok())`、裸 `if r.is_err()` 及非 Rust 文件中的同名调用。

#### Scenario: [S7:edge] Rust 负向断言全覆盖且排除正向断言与非断言控制流
- **WHEN** `computeDiffToTestAudit` 审计新增 `#[should_panic(expected = "bad ) paren")]`、`#[should_panic ]`、`assert!(res.is_err())`、`res.unwrap_err()`、`res.expect_err("msg")`、`assert!(matches!(res, Err("E")))`、`assert!(res.is_ok())`、`if res.is_err() { return; }` 的 `.rs` 测试文件，以及含 `matches!(x, Err(1))` 的非 `.rs` 文件
- **THEN** `.rs` 测试文件精确计 6 条负向断言，`assert!(res.is_ok())`、裸 `if res.is_err()` 与非 `.rs` 文件中的 Rust 语法均不被误计。

### Requirement: ESM 缺失命名导出编译期 RED 识别与防伪造校验
`classifyRedOutput` 与 `recordRedReceipt` MUST 将 Node/V8/Bun ESM 纯 TDD 缺失命名导出 `SyntaxError` 识别为合法 `weak` 编译期 RED，同时严格拒绝真实语法错误与伪造输出。

#### Scenario: [S1] Node/Bun ESM 缺失命名导出归类为合法 weak RED
- **GIVEN** 测试文件以 `import { toUniqueSlug } from '../src/slug.mjs'`（或别名 `import { foo as bar } from '../src/a.mjs'`）导入尚未实现的导出
- **WHEN** 执行 `specrule verify <id> --red` 且运行器仅报行锚定 ESM 缺导出 `SyntaxError`
- **THEN** `classifyRedOutput` 返回 `quality: "weak"` 且 `recordRedReceipt` 校验原导出名与模块说明符匹配后成功写入 RED 回执

#### Scenario: [S2] 真实 SyntaxError 与伪造缺导出字符串必须被拒绝
- **GIVEN** 输出包含真实 `SyntaxError`/`ParseError`/`Unexpected token`，或测试未导入对应 `(moduleSpecifier, exportName)` 仅打印伪造 `SyntaxError: The requested module ... does not provide an export named ...`
- **WHEN** 执行 `classifyRedOutput` 或 `recordRedReceipt`
- **THEN** 必须判定为 `invalid` 并抛出 `RED_RECEIPT_INVALID`

### Requirement: 结构化 `--defer` 高危安全与数据损毁阻断门禁
`isBlockingDeferItem` 与 `recordChangeReview` MUST 在子句级拦截中英文具体高危安全与数据损毁类延后项，同时不误伤良性或显式否定的延后项。

#### Scenario: [S3] 具体安全与数据损毁类 `--defer`（含未修复/混合句/双重否定）硬拒绝
- **GIVEN** 审查提交 `--defer` 包含 `未修复鉴权绕过与SQL注入漏洞`、`无严重问题，但存在SQL注入`、`无XSS且存在SQL注入`、`并非没有越权`、`unfixed auth bypass`、`SQL injection vulnerability`、`not without privilege escalation` 或 `data loss`
- **WHEN** 执行 `specrule review` 或 `recordChangeReview`
- **THEN** 必须抛出 `REVIEW_DEFER_BLOCKING` 并以非零退出码拒绝

#### Scenario: [S4] 良性及显式否定 `--defer` 正常记录不误拒
- **GIVEN** 审查提交 `--defer` 为 `后续可补充审计指标统计与日志脱敏埋点，不影响核心账本费率正确性`、`依赖注入重构，无SQL注入`、`未发现SQL注入漏洞` 或 `no XSS vulnerability`
- **WHEN** 执行 `specrule review` 或 `recordChangeReview`
- **THEN** 必须放行并写入 `evidence.md` 的 Deferred Items

### Requirement: 纯 JDK Java `throw new AssertionError(` 同源断言计数
`red-receipt.ts` 与 `change-manager.ts` MUST 共用同一套经过注释/字符串/Java 文本块脱敏的断言识别逻辑，支持纯 JDK `throw new AssertionError(` 且拒绝空壳自定义短别名。

#### Scenario: [S5] 纯 JDK AssertionError 计数一致且注释/文本块/短别名不误计
- **GIVEN** 无 JUnit 依赖的 Java 测试包含单行 `if`、多行 `if` 或 `try/catch` 内的 `throw new AssertionError(...)` 与 `throw new java.lang.AssertionError(...)`，同时包含注释、`"""..."""` 文本块内的伪断言及自定义短别名 `assertEq`/`assertRejects`
- **WHEN** 调用 `countAssertionsInTestContent`、`extractAssertionTokens` 或 `verify --red`
- **THEN** 仅真实代码中的 `throw new (java.lang.)?AssertionError(` 与标准断言被计入，`change-manager` 与 `red-receipt` 计数完全一致，伪断言与短别名计数为 0

### Requirement: 废弃变更与工作树切片的原子 fail-closed 清理闭环
`worktree remove` 与 `abandon` MUST 阻止切片静默遗漏与孤儿工作树/分支泄露。

#### Scenario: [S6] worktree remove 遇活切片 fail-closed 并支持 --all-slices 原子清理
- **GIVEN** 变更存在活跃 `worktreeSlices` 且无主 `worktree`
- **WHEN** 不带 `--slice` 执行 `specrule worktree remove <id>`
- **THEN** 必须以 `WORKTREE_ERROR` 失败并列出活跃切片与 `--slice`/`--all-slices` 提示；传 `--all-slices` 时先全量预检 dirty/unmerged 再统一清理（dirty 项无 `--force` 时全部不删）

#### Scenario: [S7] abandon 自动清理干净工作树并对 dirty/未合并工作树 fail-closed
- **GIVEN** 变更关联有活跃 worktree/slice
- **WHEN** 执行 `specrule abandon <id>`
- **THEN** 若全部工作树 clean 且分支无未合并提交，先清理工作树与分支再移入 `abandoned/` 并删除锚点；若存在 dirty（含 untracked）或未合并提交，必须抛出 `WORKTREE_ACTIVE` 且保持原变更目录与锚点完全不变

#### Scenario: [S8] abandon --force 先落盘 fsync SHA 审计再强删且禁止自删当前工作树
- **GIVEN** 变更关联有 dirty 或含未合并提交的工作树
- **WHEN** 在主仓库执行 `specrule abandon <id> --force`
- **THEN** 必须先将待删分支与 HEAD SHA 落盘并 fsync 到 `abandoned.json`，待全部工作树与分支删除成功后再移入 `abandoned/`；若当前目录位于待删工作树内部则 fail-closed 拒绝

### Requirement: First-Class Invariant Preservation, Strict Deterministic Renames, Windows Long-Path Worktree Safety, Actionable RED Trust Diagnostics, and Non-Destructive Finish Review Reuse
SpecRule SHALL parse non-fenced and non-indented `### Invariant:` / `### 不变量:` blocks (single-line and multi-line lists) and `## Invariants` / `## 不变量` sections independently of `### Requirement:` bodies in `parseLivingSpec`, `parseDeltaSpec`, and `mergeDeltaSpec`, preserving all baseline living invariants across `RENAMED`/`REMOVED`/`MODIFIED`/`ADDED` operations with order-preserving NFKC deduplication (retaining original text) while never allowing fenced or 4-space indented code examples to truncate a requirement body; `parseRenamePairs` SHALL deterministically accept `-`/`*`/`+`/bare `FROM:`/`TO:` lines (with optional `**bold**`, backticks/quotes, `### Requirement:`/`### 需求:` prefix, and ASCII/full-width colons) while reporting explicit line-numbered errors for dangling `FROM:` or non-empty `## RENAMED Requirements` sections yielding 0 valid pairs. In `worktree-manager.ts`, Windows git worktree/merge/remove/status calls SHALL pass per-invocation `-c core.longpaths=true` (never mutating global git config), support idempotent `--clean` retry when a slice branch is already merged, apply a 5-guard extended-path (`\\?\`) `fs.rmSync` + `git worktree prune` fallback ONLY for Windows long-path/handle removal errors on verified-clean non-symlink linked worktrees strictly realpath-contained inside `siblingBase` and outside CWD, and warn against `git stash -u` in primary dirty-worktree errors. In `verify.ts`, `parseTrustedBaseRedSpecialization` SHALL keep strict `node_modules` symlink containment unchanged while `VERIFY_COMMANDS_UNTRUSTED` for `--red --test` SHALL preserve `--test "<cmd>"` in `Fix:` and distinguish untrusted config, CLI `--test` override, and external-symlink `node_modules` rejection without persisting ad-hoc CLI overrides. In `finish.ts`, when an existing passing `review` matches current `fingerprint` and `artifactsFingerprint`, has ordered tier rank (`light < standard < strict`) >= `plan.computedTier`, and (for `strict`) has `reviewer === 'subagent'` with valid probe proof, `specrule finish` SHALL preserve that review (`notes`/`reviewer`/`deferred`) instead of clobbering it with `SECOND_PASS: skipped`, and when explicit `--notes` is supplied SHALL append with normalized deduplication so note length is monotonically non-decreasing.

#### Scenario [S1]: 末条需求 REMOVED/MODIFIED 后活规范 Invariant 完好保留且多形态 RENAMED 与 `## Invariants` 正常合并
- **GIVEN** 含 `### Invariant:`（单行或多行列表）的既有活规范与同时包含 `## RENAMED`（含 `- **FROM**:` / `* TO:` / 裸 `FROM:` 等确定性写法）、`## REMOVED`（移除末条需求）、`## MODIFIED` 与 `## Invariants` 的 delta spec
- **WHEN** 执行 `parseLivingSpec`、`parseDeltaSpec`、`mergeDeltaSpec` 与 `specrule diff`
- **THEN** 基线与新增 `Invariant` 原文均完整保留、按 NFKC 去重保序且不报 `unknownSections`，所有合法 `RENAMED` 均准确生效

#### Scenario [S2]: 围栏/缩进代码块内伪 Invariant 绝不截断需求且畸形 RENAMED 显式报错
- **GIVEN** 需求体包含围栏代码块（`` ``` `` / `~~~`）或 4 空格缩进代码块内的 `### Invariant: fake`，以及包含孤立 `FROM:` 或非空但 0 对可解析项的 `## RENAMED Requirements`
- **WHEN** 执行 `parseLivingSpec`、`parseDeltaSpec`、`mergeDeltaSpec` 与 `validateChange`
- **THEN** 伪 `### Invariant:` 完整留在需求正文不被提取截断，而孤立 `FROM:`、零解析 `RENAMED` 节、基线缺失 `FROM` 或冲突 `TO` 均报出含行号的显式错误（绝不静默返回 `⇄0 renamed`）

#### Scenario [S3]: Windows 超长路径（>260 字符）下 Worktree 创建、合并清理与失败后幂等续清全绿
- **GIVEN** 嵌套深度使 worktree 内文件路径超过 260 字符的 Git 仓库（以及已合并分支但残留 worktree 的切片状态）
- **WHEN** 执行 `createChangeWorktree`、`mergeChangeWorktree(..., { clean: true })` 与 `removeChangeWorktree`
- **THEN** 单次 `-c core.longpaths=true` 使长路径 `add`/`merge --clean`/`remove` 全部成功且不改全局 git 配置，且对已合并切片重跑 `merge --clean` 幂等跳过重复合并并完成清理

#### Scenario [S4]: Windows 清理兜底 5 重硬守卫拦截越界/符号链接/脏树且脏主树提示严禁 `git stash -u`
- **GIVEN** 指向 `siblingBase` 外部的符号链接/junction、未在 `git worktree list --porcelain` 登记的目录、含未提交改动的脏切片工作树、或主工作树存在未提交文件
- **WHEN** 触发 `removeChangeWorktree` / `mergeChangeWorktree` 及其兜底校验路径
- **THEN** 5 重硬守卫拒绝一切越界/外链/脏目录删除（不触发 `fs.rmSync`），且主树脏阻断错误明确建议使用 `git stash push -- <file>` 并警告禁止 `git stash -u`

#### Scenario [S5]: `verify --red --test` 保持外链 `node_modules` 严格拦截并输出三态可复制 `Fix:` 诊断
- **GIVEN** 已信任 `npx vitest run` 但 `node_modules` 为外部 symlink/junction 的仓库、已信任配置下的非受信任 CLI `--test` 覆写、以及配置本身未信任的仓库
- **WHEN** 在非交互模式下执行 `specrule verify <id> --red --test "npx vitest run tests/a.test.ts"`
- **THEN** `parseTrustedBaseRedSpecialization` 继续返回 `null`（零安全回退），退出码为 `3`，报错明确区分三类原因且 `Fix:` 完整保留 `--test "npx vitest run tests/a.test.ts"` 参数

#### Scenario [S6]: `--red --trust --test` 绝不持久化任意 CLI 命令或放宽前缀通配与注入防线
- **GIVEN** 含 shell 元字符/非法标志的 `--red --test` 命令，以及一次性的 `specrule verify <id> --red --trust --test "<custom>"` 调用
- **WHEN** 执行 `runVerifyCommand` 并检查本地 `trusted-commands.json`
- **THEN** 未带 `--trust` 的注入/非法标志命令仍被阻断，且带 `--trust` 的一次性 CLI `--test` 覆写不会被写入持久信任存储，后续不带 `--trust` 仍按严格策略校验

#### Scenario [S7]: `finish` 复用同指纹同产物指纹的有效 Review 并支持去重追加 `--notes`
- **GIVEN** 已通过 `verify` 且已录入详细 `review.notes`（`stage1: pass`, `stage2: pass`，`fingerprint` 与 `artifactsFingerprint` 均匹配，档位 ≥ `computedTier`，`strict` 含有效 `subagent` + probe）的变更
- **WHEN** 依次执行 `specrule finish <id>` 或 `specrule finish <id> --notes "补充边界核验"`
- **THEN** 不传 `--notes` 时原样保留已有 `review.notes`/`reviewer`/`deferred` 不覆写为 `SECOND_PASS: skipped`；传 `--notes` 时以追加方式保留原 notes 且按规范化文本去重（长度单调不减）

#### Scenario [S8]: 代码/产物指纹漂移、档位不足或 `strict` 缺有效 probe 时 `finish` 拒绝复用旧 Review
- **GIVEN** 代码或 delta spec 在审查后被修改导致 `fingerprint`/`artifactsFingerprint` 失配，或旧审查档位 `light` 低于当前 `standard`/`strict`，或 `strict` 档旧审查缺少有效 `subagent` / probe 回执
- **WHEN** 执行 `specrule finish <id>`
- **THEN** 引擎拒绝复用旧审查记录（`light`/`standard` 重新按当前指纹记录；`strict` 无有效 probe 时以 exit `2` + `PROBE_EVIDENCE_REQUIRED` 阻断）

### Requirement: 多语言盲探针隔离与可发现晋升命名
`specrule probe` 在静态审计阶段 MUST 按语言词法去注释并归一路径后，严格拦截引用 `tests/` 测试辅助代码的多语言导入（包括 Python `from/import tests`、`from .tests`、`importlib.import_module`、`__import__`、`runpy`、`sys.path` 指向 `tests`、JS/TS `from`/`require`/`require.resolve`/动态 `import()`/`vi.mock`/`jest.mock`、Go `.../tests` 与 C/C++ `#include "...tests/..."`），且 `probeReferencesProdCode()` MUST 不得因跨行正则将 Python `import unittest\nfrom ...` 误判为引用生产代码；`specrule probe --promote` MUST 按目标语言测试发现规范生成可被默认测试发现器执行的合法文件名（Python 为 `test_probe_<snake_id>_<snake_suffix>.py`，Rust 为合法下划线标识符，Go 保持 `_test.go`，JS/TS 保持 `probe-<id>-*.test.*` 向后兼容）。

#### Scenario: [S1] 多语言 tests 导入阻断与跨行穿透修复
- **WHEN** Python 探针仅包含 `import unittest\nfrom tests.test_token_guard import TestTokenSmoke`、`import tests.helper`、`importlib.import_module("tests.foo")`、`sys.path.insert(0, "tests")`，或仅包含 `import unittest\nfrom math import floor`（无任何生产代码导入），或 JS/TS 探针通过动态 `import('../tests/helper.js')`、`require.resolve('src/../tests/x')` 导入测试目录
- **THEN** `specrule probe` MUST 以 `PROBE_INVALID` 拒绝执行；而合法多行 JS/TS `import {\n  fn\n} from '../../../../src/mod.js'` 与 Python 合法生产模块导入 MUST 正常通过静态审计

#### Scenario: [S2] 多语言 probe --promote 可发现规范命名
- **WHEN** 对 `.probes/__sr_probe_token.py`（或 `.probes/test_sr_probe_token.py`）、Rust `.probes/__sr_probe_gate.rs`、Go `.probes/sr_probe_gate_test.go` 与 TS `.probes/__sr_probe_auth.test.ts` 执行 `specrule probe <id> --promote`
- **THEN** Python 晋升为合法模块名且匹配 `unittest discover -p "test_*.py"` 与 `pytest` 的 `tests/test_probe_<snake_id>_<snake_suffix>.py`（无连字符、不叠前缀、不静默覆写既有不同内容文件），Rust 晋升为下划线合法标识符 `.rs`，Go 保持 `_test.go`，TS 保持 `tests/probe-<id>-auth.test.ts` 向后兼容

### Requirement: Python RED 守恒作用域精确判定
`verifyRedReceiptAtGreen` 校验新增 Python 测试块（`blockKind === 'python'`）的外层共享符号写保护时 MUST 遵循 Python 作用域语义：跳过函数调用括号内的关键字参数（如 `self.subTest(expires_at=expires_at)`）及局部赋值/`for`/`with as` 变量，仅在块内显式声明 `global`/`nonlocal` 指向受保护外层符号时触发外层裸赋值拦截；模块顶层篡改、属性/下标写操作与 `globals()`/`vars()`/`setattr`/`__dict__`/`monkeypatch`/`unittest.mock` MUST 继续严格阻断。

#### Scenario: [S3] Python 关键字参数零误报与真实外层篡改零漏报
- **WHEN** 已录 RED 的 Python 测试文件顶层存在含 `expires_at` 形参的辅助函数与全局常量 `SECRET`，GREEN 阶段新增测试方法包含 `for expires_at in (1, 2): with self.subTest(expires_at=expires_at):` 或局部变量赋值 `SECRET = "local"`
- **THEN** `verifyRedReceiptAtGreen` MUST 判定守恒通过（零误报）；若新增测试块包含 `global SECRET` 并重绑 `SECRET = "tampered"`，或通过 `SHARED[0] = 1`、`SHARED.val = 1`、`globals()["SECRET"] = "x"`、`setattr(...)` 篡改外层共享状态，MUST 判定守恒失败（`valid === false`）

### Requirement: 审前 RED 豁免与审后受限刷新无死锁协作
`ReviewedWorkspaceSnapshot` v2 MUST 在审查快照中记录 `allowNoRedReasonAtReview` 与各测试文件的 skip/only/xfail 跳过标记基线（旧快照缺失字段按 fail-closed 未豁免处理）。当变更在**审前**已通过有效 `--allow-no-red` 豁免过审、审后未删改 `.red-receipt.json` 且豁免理由未变、同时满足全部 6 重受限刷新门禁（含测试文件/用例/断言零缩水与零新增 skip/only/xfail 标记）时，`specrule verify <id> --refresh-review` MUST 成功刷新审查并写入审计记录；若审前未豁免、审后新增或篡改豁免理由、组合 `--refresh-review --allow-no-red`、或在审后新增 skip/only/xfail 标记，MUST 以 `REVIEW_REFRESH_DENIED` 拒绝。

#### Scenario: [S4] 审前豁免受限刷新解死锁与审后逃逸阻断
- **WHEN** `standard` 变更在 `review` 前已记录 `.red-receipt.json` 并通过 `--allow-no-red "<reason>"` 完成验证与过审，审后仅做有界修复（≤2 文件、≤40 行、零删断言、零新增 skip）并执行 `specrule verify <id> --refresh-review`
- **THEN** 刷新 MUST 成功（`refreshCount === 1`）并追加审计记录；若审前未豁免却在审后改坏 RED 块、或审后篡改 `allowNoRedReason`、或审后在测试文件中新增 `it.skip`/`@unittest.skip`/`@pytest.mark.xfail`、或传 `--refresh-review --allow-no-red`，MUST 以 `REVIEW_REFRESH_DENIED` 拒绝

### Requirement: PreToolUse 只读外部 Store 与分段 Shell 写入护栏
`hooks/pre-tool-guard.mjs` MUST 同时保护冲突计划目录（`docs/plans/`、`docs/superplans/`、`openspec/changes/`）与只读外部规范存储缓存（`specrule/.stores/`、`specrule/stores.lock`），覆盖 `Write`/`Edit`/`MultiEdit`/`NotebookEdit` 路径参数以及按引号感知逻辑分段（`;`/`&&`/`||`/`|`）的 Shell 命令写入汇聚（`>`、`>>`、`>|`、`tee`、`Set-Content`、`Add-Content`、`Out-File`、`New-Item`、`Remove-Item`、`cp`/`mv`/`rm`/`touch`/`mkdir`、`sed -i`、`[IO.File]::Write` 等），同时保证纯只读命令与无重定向写汇聚的 `specrule sync --stores` / `specrule context` 零误报；适配器安装器与 `hooks.json` MUST 将 `PreToolUse` matcher 同步扩展覆盖 `MultiEdit|NotebookEdit|Bash` 与 `run_command`。

#### Scenario: [S5] PreToolUse 只读 Store 与 Shell 分段写入拦截
- **WHEN** `guardMode: block` 下触发 `Edit`/`Write`/`MultiEdit` 修改 `specrule/.stores/org/spec.md` 或 `specrule/stores.lock`，或触发 `Bash` 执行 `echo hi > docs/plans/x.md`、`Set-Content docs/plans/x.md "hi"`、`specrule status; echo x > docs/plans/a.md`、`specrule status > docs/plans/a.md`、`tee specrule/.stores/org/spec.md`
- **THEN** `pre-tool-guard.mjs` MUST 拦截拒绝（deny / exit 2）；而对 `cat specrule/.stores/org/spec.md`、`rg foo docs/plans`、`git status`、`echo ok 2>&1`、`specrule sync --stores`、`specrule context src/a.ts --refresh-stores` MUST 静默放行零误报

### Requirement: 核心引擎模块化拆解与薄 Facade 兼容导出
五大核心模块（`red-receipt`、`probe-runner`、`worktree-manager`、`change-manager`、`traceability`）MUST 拆分为单一职责子目录模块，且原 `src/core/<module>.ts` 入口 MUST 作为薄 Facade 完整重导出全部既有公开 API（零破坏既有调用方与契约测试）；同时 MUST 提供纯 TypeScript 表驱动 8 语言 `LanguageDriver` 注册表（覆盖 `js`、`python`、`go`、`rust`、`java`、`csharp`、`cpp`、`kotlin`），严禁引入任何原生二进制或 WASM 运行时依赖。

#### Scenario: [S1] 薄 Facade 公开 API 全量兼容与表驱动 LanguageDriver 注册
- **WHEN** 外部调用方从 `src/core/{red-receipt,probe-runner,worktree-manager,change-manager,traceability}.ts` 导入全部既有公开函数/常量，并查询 `LANGUAGE_DRIVERS` 注册表（按语言 ID 或文件扩展名检索 8 种语言）
- **THEN** 所有既有导出符号 MUST 保持类型与运行时行为完全一致，且 `LANGUAGE_DRIVERS` MUST 返回 8 种受支持语言的完整驱动定义（含扩展名、注释风格、命令特化契约），不依赖任何原生/WASM 模块

### Requirement: CI 单文件行数硬守卫（防巨型文件回潮）
仓库 MUST 提供确定性行数检查脚本 `scripts/check-file-size.mjs` 并接入 CI 工作流（`.github/workflows/ci.yml` 与 `package.json#scripts.lint:size`）：五大拆解后模块及其全部子模块与新增文件 MUST 严格 `<=800` 行；其余未拆存量文件 MUST 受只降不升棘轮上限约束；超限时脚本 MUST 以非零退出码阻断 CI 并输出精准超限文件路径与行数。

#### Scenario: [S2] 单文件行数检查通过与超限阻断
- **WHEN** 在完成拆解的仓库执行 `node scripts/check-file-size.mjs`
- **THEN** MUST 返回退出码 `0`（五大拆解模块及其全部子模块均 `<=800` 行）；当以临时目录或超限测试文件（如 850 行 `.ts` 文件）调用 `checkFileSizes()` 时 MUST 返回失败并列出超限文件路径与实际行数

### Requirement: 跨机协作基线锚点与异机 Worktree 路径安全降级
当变更在未建立本地 `refs/specrule/anchors/<id>` 的异机环境中检出、且 `.specrule.yaml` 记录的 `baseSha` 因原机 amend/rebase 不可达时，`resolveChangeBaselineDiffRange()` MUST 在确保无法洗白 diff 的前提下安全降级（优先复用可达且非 `HEAD^{tree}` 的 `baseTree`，否则仅当存在指向非当前 `HEAD` 严格祖先的追踪/默认主分支 `merge-base` 时降级并标记 `degradedCrossMachine: true`，同时提供显式 `reanchorChangeBaseline()` 能力）；若本地锚点存在且发生漂移、或 `baseTree === HEAD^{tree}` 企图洗白、或无合法历史基线，MUST 仍以 `BASELINE_TAMPERED` fail-closed 拦截。`resolveMetaWorktreePath()` 遇到异机/跨系统绝对路径（如 Windows 盘符路径落在 POSIX 或 POSIX 根路径落在 Windows，或本机不存在的外部绝对路径）MUST 尝试映射至本地 `<repo>-worktrees/<basename>`，若不存在则安全返回 `null`。

#### Scenario: [S1] 跨机不可达基线安全降级与本地篡改 fail-closed
- **WHEN** 异机检出无本地 `refs/specrule/anchors/<id>` 的分支且 `baseSha` 不可达，但 `.specrule.yaml` 保留了非 `HEAD^{tree}` 的可达历史 `baseTree`（或仓库存在严格祖先 `main` `merge-base`）；同时 `.specrule.yaml` 中 `worktree` 字段记录了跨系统异机绝对路径（如 `/Users/alice/repo-worktrees/chg` 或 `D:\other\repo-worktrees\chg`）
- **THEN** `resolveChangeBaselineDiffRange()` MUST 安全降级返回非空 diff 范围且 `degradedCrossMachine === true`，`resolveMetaWorktreePath()` MUST 安全降级为 `null`（或本机同名已注册 worktree 路径）；而若本地 `refs/specrule/anchors/<id>` 存在却篡改 `baseSha`，或用 `HEAD^{tree}` 冒充 `baseTree` 企图洗白，MUST 仍抛出 `BASELINE_TAMPERED`

### Requirement: 非 src 目录项目语言探测
当无显式测试命令线索且无顶层构建清单时，`detectProjectProbeLang()` MUST 除 `src/` 外一并扫描仓库根目录源码文件、Go 惯例目录（`cmd/`、`pkg/`、`internal/`）、Unity `Assets/Scripts/` 及 `lib/`/`app/`/`packages/`（跳过 `.git`/`node_modules`/`tests`/`scripts`/`specrule` 等非生产目录），防止合法非 `src/` 项目被误判回退为 `'js'`。

#### Scenario: [S2] 非 src 布局（Go cmd/pkg、Unity Assets/Scripts、根目录 Python）准确探测
- **WHEN** 在无构建清单且未配置 `testCommand` 的临时项目中分别仅放置 `cmd/server/main.go`、`Assets/Scripts/Player.cs`、`app.py`（根目录）
- **THEN** `detectProjectProbeLang()` MUST 分别准确返回 `'go'`、`'csharp'`、`'python'` 而非误回退 `'js'`

### Requirement: Rust 跨行局部断言增量 Diff 与 Python 多级 PEP 420 命名空间包
`computeDiffToTestAudit()` 扫描 Rust（`.rs`）增量工作区或合并提交 diff 时，若新增/修改行落在多行 `assert!(`、`assert_eq!(`、`assert_ne!(`、`debug_assert!(` 或 `#[should_panic(` 语句内部，MUST 向上向下展开至完整封闭断言语句再执行负向断言计数，且绝不得把普通 `if res.is_err()` 误计入；`resolvePythonUnittestDottedTestFile()` MUST 支持多级嵌套 PEP 420 无 `__init__.py` 命名空间包（如 `tests.unit.auth.test_guard`）。

#### Scenario: [S3] Rust 跨行局部断言不漏计与多级 PEP 420 命名空间包
- **WHEN** 已提交的 Rust 测试文件中已有多行 `assert!(\n    old_ok()\n);`，工作区仅修改中间一行为 `res.is_err()`；同时 Python 仓库存在无任何 `__init__.py` 的 `tests/unit/auth/test_guard.py`
- **THEN** `computeDiffToTestAudit()` MUST 计入该负向断言（`addedNegativeAssertions >= 1`），且对普通 `if res.is_err() {}` 仍计 `0`；`resolvePythonUnittestDottedTestFile()` MUST 解析 `tests.unit.auth.test_guard` 为 `tests/unit/auth/test_guard.py`

### Requirement: Helper 低误报治理（JS 箭头函数与 Python 纯装饰器）
`verifyRedReceiptAtGreen()` 校验新增测试文件外部骨架时 MUST 容忍无副作用、不遮蔽受保护符号、不包裹 RED 块的新增顶层 JS/TS 箭头函数 helper（`const helper = (...) => { ... }` 与表达式体 `const helper = (...) => expr`）以及带白名单纯装饰器的 Python helper（`@staticmethod`、`@classmethod`、`@property`、`@lru_cache`/`@functools.lru_cache`、`@cache`/`@functools.cache`、`@dataclass`/`@dataclasses.dataclass`），同时 MUST 继续严格拦截含 `eval`/`beforeEach`/`skip`/外层符号修改的恶意箭头 helper 以及非白名单/高危 Python 装饰器（`@pytest.fixture`、`@unittest.skip`、`@patch`、带函数调用参数的装饰器）。

#### Scenario: [S4] 合法箭头与纯装饰器 Helper 零误报，恶意 Helper 零漏报
- **WHEN** GREEN 阶段在已录 RED 的 TS/Python 测试文件顶层新增合法 `const makeUser = (id: number) => ({ id, role: 'user' });` 或带 `@staticmethod` / `@functools.lru_cache(maxsize=16)` 的 Python 纯 helper
- **THEN** `verifyRedReceiptAtGreen()` MUST 判定守恒通过（`valid === true`）；而若新增箭头 helper 修改外层受保护符号或含 `eval`/`beforeEach`，或新增 Python helper 带 `@pytest.fixture` / `@unittest.skip` / `@lru_cache(maxsize=evil())`，MUST 判定守恒失败（`valid === false`）

### Requirement: 适配器诚实成熟度分层标识
`specrule tools --json` MUST 在保留 `maturity: 'verified' | 'community'` 向后兼容的同时输出显式 `experimental: boolean` 字段（4 个已实测核心工具为 `false`，20 个未真机实测社区适配器为 `true`），并在 CLI 与中英文 README 中清晰标注“4 个已真机验证（`verified`）+ 20 个实验性社区适配（`experimental / unverified`）”。

#### Scenario: [S5] 适配器 CLI 与 README 诚实标注 experimental 状态
- **WHEN** 执行 `specrule tools --json` 及核查 `README.md`、`README_en.md`
- **THEN** `claude`/`codex`/`antigravity`/`universal` MUST 返回 `maturity: "verified", experimental: false`，其余 20 个适配器 MUST 返回 `maturity: "community", experimental: true`，且双语 README MUST 明确区分 4 个已验证核心与 20 个实验性社区适配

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

### Requirement: 完备受信任单文件 RED 特化与裸路径安全展开
`diagnoseTrustedBaseRedSpecialization` MUST 完整支持 `LanguageDriver` 已声明的 `node --test`（含空格/等号 `--test-name-pattern`）、`jest`（仓库 `node_modules/jest` 包边界内）与 `python[3] [-B] -m unittest`（含 `-k` 过滤与 `discover` 基命令特化），并在已授信基命令下安全展开裸仓库内测试文件路径（`--test tests/foo.test.mjs` 等）；`parseSafeTargetedRedCommand` MUST 同步支持空格版 `--test-name-pattern` 并继续在零授信通道阻断 `unittest -k`；所有特化 MUST 走 `shell: false`、规范化 argv 数组直传与原始 `..` / `realpath` 越界拒绝。

#### Scenario [S1]: 合法多语言单文件与裸路径 RED 特化放行与非法注入阻断
- **GIVEN** 仓库已授信 `node --test`、`npx jest`、`python -B -m unittest discover ...`、`cargo test` 或 `go test ./...`
- **WHEN** 用户执行 `--red --test` 传入单文件特化（含空格参数 `--test-name-pattern`、`unittest -k` 或裸相对测试文件路径）或传入 `-e`/`--eval`/`-r`/`--import`/`--loader`/`-c`/`--config`/越界 symlink/shell 元字符
- **THEN** 合法单目标全部返回 `shell: false` 可执行元组，所有注入参数、越界 symlink 与非法目标均 fail-closed 拦截

### Requirement: STRICT 盲探针一次命中精准契约提示
当 `specrule finish` 命中 `STRICT` 阻断并输出 `PROBE_EVIDENCE_REQUIRED` 时，提示文案与 JSON `next` MUST 精确列出本次变更的推荐 `.probes/` 目标文件名（匹配项目 JS/ESM/TS/Python/Go/Rust 后缀）、变更生产文件相对导入路径、规格中提取的 `[S1]`/`[S2]` 场景标签要求以及 `2-4 cases / <=12 assertions / <=150 code lines / NEVER import tests/` 约束，且不得泄露测试代码或实现细节。

#### Scenario [S2]: STRICT 门禁输出精确盲探针契约信息
- **GIVEN** `STRICT` 变更修改 `src/auth/file-guard.mjs` 且规格包含 `[S1]`、`[S2]`
- **WHEN** 未跑盲探针直接执行 `specrule finish <id>`（文本与 `--json` 模式）
- **THEN** 退出码为 `2` 且提示包含 `.probes/` 精确路径、`../../../../src/auth/file-guard.mjs` 相对导入提示、`[S1]`/`[S2]` 标签要求与禁导 `tests/` 规则

### Requirement: 双向作用域活规范机械护栏
`src/core/spec-guardrails.ts`（由 `spec-index.ts` 重导出）MUST 支持 `<!-- specrule-forbid: /regex/flags [in <glob>] | reason -->` 可选路径限定与 `<!-- specrule-require: /regex/flags in <glob> | reason -->` 正向必含契约，同时保持基线防篡改（`FORBID_RULE_TAMPER` / `REQUIRE_RULE_TAMPER`）与 ReDoS/非法作用域拦截（`FORBID_INVALID_RULE` / `REQUIRE_INVALID_RULE`）。

#### Scenario [S3]: 作用域内正向/负向护栏精准拦截且不误伤无关模块、抗注释伪造与抗基线删改
- **GIVEN** 活规范声明 `specrule-forbid: /eval\(/ in src/rules/**` 与 `specrule-require: /ERR_TENANT_REQUIRED/ in src/users/**`
- **WHEN** 变更修改 `src/users/export.mjs` 缺失该错误码或仅写在注释中，或修改无关文件 `src/other/foo.mjs`，或删改基线 `specrule-require` 规则，或声明无作用域/越界/`specrule/**`/`tests/**` 的非法 `specrule-require`
- **THEN** 命中作用域缺失或注释伪造报 `REQUIRE_VIOLATION`，无关模块零误报，删改基线报 `REQUIRE_RULE_TAMPER`，非法作用域或 ReDoS 报 `REQUIRE_INVALID_RULE`

### Requirement: Deterministic CI Concurrency, Go Live Verification, C# Single-Project Native Auto-Probe, Upgrade Compatibility, and Honest GUI IDE Verification Protocol
SpecRule SHALL guard `.github/workflows/ci.yml` against macOS ARM64 queue starvation via PR-scoped `concurrency` and a 5-job matrix (`exclude: macos-latest + Node 20`), verify real `go test` RED-to-GREEN closures on 3-OS CI, support zero-config `native` C# blind probes exclusively for unambiguous single SDK-style test `.csproj` repositories (`shell: false`, anti-`partial`/anti-collision class filtering, and zero-test false-green rejection), preserve `v0.7`/`v0.8 → v0.9` upgrade compatibility via regression tests, and enforce a two-level GUI IDE verification protocol keeping `trae`/`cursor`/`windsurf` honestly `community` until real GUI session loading evidence is recorded while documenting why C/C++ stays `manual-cmd`.

#### Scenario [S1]: `.github/workflows/ci.yml` 具备仅限 PR 取消的并发锁与 5-job 跨平台矩阵
- **GIVEN** 仓库的 `.github/workflows/ci.yml`
- **WHEN** 检查并发配置与 `strategy.matrix`
- **THEN** 顶层声明 `concurrency`（`cancel-in-progress` 仅在 `pull_request` 生效，绝不取消 `main` 推送），显式排除 `macos-latest` + Node 20（保留 Ubuntu 20/22、Windows 20/22、macOS 22），且不引用已退役的 `macos-13`

#### Scenario [S2]: `go test` 纳入 3-OS 真构建 RED→GREEN 闭环测试且诚实同步验证矩阵
- **GIVEN** `tests/v090-compiled-live-red.test.ts` 与 `docs/verification/adapter-verification-v090.md`
- **WHEN** 在装有 `go` 工具链的 3-OS CI 环境运行真实 Go 套件（缺工具链时显式 `skipIf`）
- **THEN** 无需 `--trust` 即可完成受信任 `go test -run` RED→GREEN 与原生 Go 盲探针闭环并清理临时文件，验证矩阵诚实标注 Go 与 C# 能力并解释 C/C++ 维持 `manual-cmd`

#### Scenario [S3]: C# 单测试 `.csproj` 零配置 `native` 盲探针安全闭环，且对歧义/劫持/空跑严格 fail-closed
- **GIVEN** 包含唯一 SDK-style 测试 `.csproj` 的 C# 仓库（正向）与含多测试 `.csproj`、禁用默认编译项、`partial class` 或类名碰撞/后缀劫持的仓库（负向）
- **WHEN** 执行 `getLanguageDriverById('csharp')`、`detectProbeRunnerCommand`、`probeReferencesProdCode` 与 `buildStrictProbeActionGuidance`
- **THEN** `csharp` 声明 `autoProbe: 'native'`（`java`/`kotlin`/`cpp` 保持 `manual-cmd`）；唯一测试 `.csproj` 自动安全挂载并生成 `shell: false` 的 `dotnet test <proj> --nologo --filter` 计划（支持同命名空间生产类型引用与 C# 探针指引）；多测试 `.csproj`、非 SDK 项目、`partial class` 与已有类名碰撞/后缀劫持均严格报错拒绝，且 0 测试通过输出不得判定为 PASS

#### Scenario [S4]: `v0.7`/`v0.8` 历史仓库升级到 `v0.9` 后 `update`/`doctor`/`validate`/`context` 平滑兼容且损坏配置 fail-closed
- **GIVEN** 缺少新可选字段的旧版 `specrule/config.yaml`、旧 `Write|Edit` Claude Hook、含用户自定义文本的 `AGENTS.md`/`CLAUDE.md` 与旧版活规范护栏
- **WHEN** 执行 `specrule update`、`specrule doctor --json`、`specrule validate --all` 与 `specrule context --json`（以及传入语法损坏配置负向用例）
- **THEN** 正常老仓无缝升级、自动补全 Claude `PreToolUse` matcher、保留全部用户自定义文本与旧护栏且全检通过；语法损坏配置严格 fail-closed 报错且不破坏既有文件

#### Scenario [S5]: GUI IDE 两级防注水验证协议落地且 `Trae CN` 摸底记录诚实保持 `community`
- **GIVEN** `docs/verification/gui-ide-verification-protocol.md`、`docs/verification/adapter-verification-v090.md`、`src/adapters/registry.ts` 与中英文 `README`
- **WHEN** 校验 GUI IDE 转正门槛、本机 `Trae CN` Level-1 摸底证据及适配器成熟度标签
- **THEN** 协议明确要求 Level-1 文件系统校验 + Level-2 真实 GUI 会话加载证据方可转正；`trae`/`cursor`/`windsurf` 保持 `maturity: 'community'`；中英文 `README` 同步 `v0.9.x` 套件数、C# 单项目自动探针与 C/C++ `manual-cmd` 原因说明

### Requirement: Permanent 0.n.x Milestone Compatibility Policy, Out-of-Repo JVM Shell-False Launcher, Maven Single-Module Native Auto-Probe, and Live 3-OS JVM CI
SpecRule SHALL formalize its permanent `0.n.x` rolling-milestone compatibility policy across bilingual docs and `SECURITY.md` (committing additive stability for CLI commands, exit codes, and `specrule/` on-disk formats while marking internal `src/` layouts non-public and removing pre-`1.0` promises), resolve Maven and Gradle strictly outside the repository via a `shell: false` direct `java.exe` launcher on Windows (`plexus-classworlds` / `gradle-launcher`, stripping `JAVA_TOOL_OPTIONS`/`_JAVA_OPTIONS`/`JDK_JAVA_OPTIONS`/`MAVEN_OPTS`/`GRADLE_OPTS`, ignoring `.mvn/jvm.config`, and verifying `realpathSync.native` containment), support zero-config `native` Maven blind probes exclusively for unambiguous single-module root `pom.xml` repositories (stack-aware Java/Kotlin lexical masking, Java ASCII `\uXXXX` rejection, repo-wide class collision blocking, and anchored Surefire zero-test rejection), and verify real Maven/Gradle RED-to-GREEN + offline execution in 3-OS CI with `~/.m2` and `~/.gradle` caching.

#### Scenario [S1]: 永久 `0.n.x` 持续里程碑契约落地并清除全部 `1.0 前`/`pre-1.0` 误导表述
- **GIVEN** `README.md`、`README_en.md` 与 `SECURITY.md`
- **WHEN** 检查版本策略与兼容性声明
- **THEN** 全文不再出现 `1.0 前` 或 `pre-1.0` 承诺，明确声明永久 `0.n.x` 持续里程碑模式，清晰区分稳定公开契约（CLI/退出码/`specrule/` 磁盘格式/Hook 协议）与非公开内部 `src/` 模块边界

#### Scenario [S2]: 仓外 `java.exe` JVM 安全启动器跨平台保持 `shell: false` 并剥离高危环境变量
- **GIVEN** 系统安装目录（仓外非软链）与仓内伪装目录、软链逃逸 JAR、多 JAR 歧义及带 `JAVA_TOOL_OPTIONS`/`_JAVA_OPTIONS`/`MAVEN_OPTS`/`GRADLE_OPTS` 的宿主环境
- **WHEN** 解析 Maven / Gradle 启动器与受信任 RED 特化命令
- **THEN** 合法仓外安装根枚举唯一 `plexus-classworlds-*.jar` / `gradle-launcher-*.jar` 并通过仓外 `java.exe` 以 `shell: false` 启动、剥离全部高危 JVM 环境变量且强制英文输出；仓内路径、软链逃逸或非唯一 JAR 严格 fail-closed 返回 `null`

#### Scenario [S3]: Maven 单模块 `native` 自动盲探针与 Java/Kotlin 栈式词法安全闭环
- **GIVEN** 单模块根 `pom.xml` 仓库（正向）与多模块 `<modules>`、`<packaging>pom</packaging>`、`<skipTests>true</skipTests>`、`.mvn/extensions.xml`、Java ASCII `\u002a` 逃逸、文本块 `"""..."""` 伪造导入及全仓类名碰撞（负向）
- **WHEN** 执行 `getLanguageDriverById('java')`、`detectProbeRunnerCommand`、`probeReferencesProdCode` 与 `buildStrictProbeActionGuidance`
- **THEN** `java` 声明 `autoProbe: 'native'`（`kotlin`/`cpp` 暂保持 `manual-cmd`），Java 文本块不再伪造生产导入，单模块 Maven 探针给出精确类名指引并在无 `mvn` 时仍先校验 ASCII `\u` 逃逸与全仓类名碰撞（报 `PROBE_INVALID`）；多模块/POM 打包/跳过测试/`.mvn` 扩展严格 fail-closed（`PROBE_RUNNER_REQUIRED`），且 Surefire 0-测试/纯跳过/stdout 伪造输出均被判定为失败

#### Scenario [S4]: 3-OS CI 接入 `~/.m2` 与 `~/.gradle` 缓存及真实 Maven/Gradle 离线实机测试
- **GIVEN** `.github/workflows/ci.yml`、`.github/workflows/release.yml` 与 `tests/v0100-jvm-live.test.ts`
- **WHEN** 检查 CI 缓存配置与真实 JVM 端到端测试套件
- **THEN** `ci.yml` 与 `release.yml` 均配置 `actions/cache@v4` 缓存 `~/.m2/repository` 与 `~/.gradle/caches`，`tests/v0100-jvm-live.test.ts` 覆盖真实 `mvn test -Dtest=` RED→GREEN、`-o` 离线复跑、Maven 单模块 `native` 盲探针及 `gradle test --tests` RED→GREEN + `--offline --no-daemon`（本地缺工具链时显式 `skipIf`）

### Requirement: 单模块 Gradle Java/Kotlin `native` 自动盲探针与新鲜 JUnit XML 校验
- `LanguageDriver` 中 `kotlin.autoProbe` 必须升级为 `'native'`（7 语言 `native` + C/C++ 永久 `manual-cmd`），且仅对无歧义单模块根 `build.gradle` / `build.gradle.kts` 仓库启用 `shell: false` 零配置 Gradle 自动盲探针（通过仓外 `resolveSystemJvmToolOutsideRepo('gradle', projectRoot)` + `buildJvmEnvStripOverlay()` + `--no-daemon --rerun-tasks --console=plain` 执行，绝不执行 `./gradlew`）。
- 必须在遇到混合 `pom.xml`+`build.gradle*`、双根构建脚本、多子项目 `settings.gradle(.kts)`（含 `include`/`includeFlat`/`includeBuild`）、嵌套子 `build.gradle*`、`buildSrc/`、`init.gradle*`、`gradle.properties` 危险 `-javaagent:` 选项、自定义 `sourceSets` 测试目录或测试禁用配置（`enabled = false` / `onlyIf { false }` / `ignoreFailures = true` / `junitXml.required = false`）时 fail-closed 回退 `manual-cmd`。
- 执行前必须安全清理目标探针类的旧 `build/test-results/test/TEST-<exactFqn>.xml`（先做全仓类名防撞校验与 symlink/越界校验），执行后必须验证 `BUILD SUCCESSFUL`（拒绝 `NO-SOURCE`/`SKIPPED`/`UP-TO-DATE`/`FROM-CACHE`）以及每个探针类均生成全新非 symlink 的 `TEST-<exactFqn>.xml` 且 `name === exactFqn`、`failures === 0`、`errors === 0`、`tests - skipped >= 1`，规避 macOS/Linux 1 秒 `mtime` 粒度与预埋 XML 伪造。

#### Scenario: [S1] 单模块 Gradle 原生盲探针发现、新鲜 XML 校验与多模块/伪造 fail-closed
- GIVEN 单模块根 `build.gradle(.kts)` 仓库与合法 Java/Kotlin 探针，以及多项目 `include(":sub")`、嵌套子构建脚本、预埋旧 XML 或 `NO-SOURCE`/`UP-TO-DATE` 输出
- WHEN 执行 Gradle 项目发现、原生探针计划生成及 `verifyGradleProbeXmlResults` 校验
- THEN 合法单模块生成 `shell: false` 原生计划并校验全新 `TEST-<exactFqn>.xml` 至少 1 个非跳过通过用例；多模块/伪造/0 测试/静默 `-q` 一律 fail-closed 拦截

#### Scenario: [S2] 人工 60 秒 GUI IDE Level-2 沙盒脚本与适配器诚实分级
- GIVEN 开发者执行 `scripts/prepare-ide-level2-sandbox.mjs --tool trae` 及 `--verify <sandboxDir>`
- WHEN 创建隔离临时 Git 仓库、初始化适配器并核验 SHA-256 清单
- THEN 生成包含 3 条实操提示词的 `LEVEL2_CHECKLIST.md` 与 `sandbox-manifest.json`，完整保留用户自定义规则文件，且 `src/adapters/registry.ts` 中 `trae`/`cursor`/`windsurf` 保持 `community` 不伪造升级

#### Scenario: [S3] `v0.10.0` 发版元数据、7+1 语言矩阵与永久 `0.n.x` 文档一致性
- GIVEN `package.json`、`.claude-plugin/plugin.json`、`.claude-plugin/marketplace.json`、`SECURITY.md`、`CHANGELOG.md`、`ARCHITECTURE.md`、`README.md`、`README_en.md` 与 `docs/verification/adapter-verification-v090.md`
- WHEN 核验版本号与多语言/适配器文档契约
- THEN 版本一致锁定为 `0.10.0` / `0.10.x`，准确记录 7 语言 `native` 自动盲探针 + C/C++ 永久 `manual-cmd` 与 5 核心 + 19 社区适配器，且全仓库不含 `1.0 前` / `pre-1.0` 承诺

#### Scenario: [S4] 3-OS CI Gradle 离线零配置盲探针与 Kotlin `.kt` 探针提示/晋升闭环
- GIVEN `tests/v0100-jvm-live.test.ts`、`src/core/probe-runner/probe-hint.ts` 与 `src/core/probe-runner/orchestrator.ts`
- WHEN 在单模块 Gradle 仓库执行 `--promote`、生成 Kotlin 探针行动指南及 3-OS 离线 Gradle 盲探针回归
- THEN Kotlin `.kt` 生成 `SrProbeAdversarialTest.kt` 行动指南，Gradle Java/Kotlin `--promote` 落入 `src/test/{java|kotlin}/<pkg>/` 且保留公开 Java 类名，3-OS 实时 Gradle 测试覆盖零配置盲探针与临时挂载清理

### Requirement: 全仓 `src/` 100% `<= 800` 行零历史棘轮清零与薄门面完全向后兼容
- `scripts/check-file-size.mjs` 中 `LEGACY_RATCHET_CEILINGS` 不得包含任何 `src/` 路径（仅保留独立单文件副本 `hooks/pre-tool-guard.mjs`），且 `src/` 下所有 `.ts` 文件行数均严格 `<= 800` 行。
- 原 6 个历史大文件（`src/core/review-planner.ts`、`src/core/spec-index.ts`、`src/adapters/installer.ts`、`src/commands/verify.ts`、`src/core/validator.ts`、`src/commands/finish.ts`）必须拆分为单一职责内聚子模块，并在原路径保留 `<= 80` 行的薄门面全量 re-export 原有全部公共函数、常量与类型，确保零破坏性变更与零循环依赖。
- 发版元数据按 `0.10.x` 小版本策略同步至 `0.10.2`（`package.json`、`.claude-plugin/plugin.json`、`.claude-plugin/marketplace.json`、`CHANGELOG.md`、`ARCHITECTURE.md`）。

#### Scenario: [S1] 清零全部 6 条 `src/` 历史棘轮且全仓 `src/` 100% `<= 800` 行
- GIVEN `scripts/check-file-size.mjs` 与整个 `src/` 目录
- WHEN 核查 `LEGACY_RATCHET_CEILINGS` 键集合并执行 `checkFileSizes(repoRoot)`
- THEN `LEGACY_RATCHET_CEILINGS` 中零 `src/` 条目、仅保留 `hooks/pre-tool-guard.mjs`，`checkFileSizes` 通过且全部 `src/**/*.ts` 行数 `<= 800`、6 个原门面文件均 `<= 80` 行

#### Scenario: [S2] 6 个原模块门面全量运行时导出与既有语义 100% 向后兼容
- GIVEN 拆分后的 6 个原路径门面（`review-planner.js`、`spec-index.js`、`installer.js`、`verify.js`、`validator.js`、`finish.js`）
- WHEN 动态导入并逐一校验原有公共函数与常量导出
- THEN 全部既有导出均存在且类型正确、无循环导入初始化异常，全量 64 套既有测试零行为回归

#### Scenario: [S3] `v0.10.2` 版本锁与架构文档同步一致
- GIVEN `package.json`、`.claude-plugin/*.json`、`CHANGELOG.md`、`ARCHITECTURE.md`
- WHEN 核验版本号与模块化结构描述
- THEN 版本一致为 `0.10.2`，`CHANGELOG.md` 记录 `## [0.10.2]`，`ARCHITECTURE.md` 准确反映 `src/` 零 legacy 棘轮全模块化布局

### Requirement: 全仓 `src/` 零运行时循环依赖、常驻架构防漂移守卫与 Release 流水线防争抢加固
遵循既有 `specrule/specs/spec-engine/spec.md` 不变量，全仓 `src/` MUST 保持 0 条运行时循环依赖与 0 条大小写敏感相对导入错误，由零依赖常驻脚本 `scripts/check-cycles.mjs`（`npm run lint:cycles`）在本地与 3-OS CI/Release 门禁强制拦截；全部 12 个核心/适配器/命令薄门面 MUST 保持 `dist/` 运行时导出与 `.d.ts` 完整一致；`hooks/pre-tool-guard.mjs` MUST 与核心引擎共享一致的冲突计划目录与只读存储拦截语义；`scripts/check-file-size.mjs` MUST 保留 800 行硬拦截并输出 700 行软预警；`.github/workflows/release.yml` MUST 在保留三平台（`ubuntu-latest`/`macos-latest`/`windows-latest`）验收底线的前提下，通过 `wait-for-ci`、`concurrency` 与 `workflow_dispatch`（`tag` 输入）彻底消除与 `CI (main)` 同秒争抢 `macos-latest` 导致的 15 分钟排队取消。

#### Scenario [S1]: 零运行时循环依赖与大小写敏感导入常驻守卫（含正向与负向拦截）
- **GIVEN** 全仓 `src/` 已清零全部 9 条历史运行时循环依赖且配置 `scripts/check-cycles.mjs`（`npm run lint:cycles`）
- **WHEN** 在本仓运行 `checkSourceCyclesAndImports(repoRoot)` 及在隔离临时目录构造双文件循环依赖与大小写不匹配导入
- **THEN** 本仓实测返回 `cycles: []` 且 `caseMismatches: []`（退出码 `0`）；负向隔离测试必须返回非零退出码并精准报告循环路径与大小写失配路径。

#### Scenario [S2]: 12 个核心薄门面 `dist/` 运行时导出快照与 `.d.ts` 完整性锁定
- **GIVEN** 已完成 `npm run build` 产出 `dist/` ESM 产物
- **WHEN** 直接通过原生 ESM `import()` 加载全部 12 个模块化门面（含 `git-commits`、`red-receipt`、`probe-runner`、`worktree-manager`、`change-manager`、`traceability`、`review-planner`、`spec-index`、`validator`、`installer`、`verify`、`finish`）
- **THEN** 每个门面的运行时具名导出集合均与契约快照 100% 匹配且对应 `.d.ts` 声明文件均存在。

#### Scenario [S3]: `hooks/pre-tool-guard.mjs` 冲突计划目录与只读存储行为一致性防漂移
- **GIVEN** 隔离仓库启用 `workflow.guardMode: block` 且存在 `specrule/config.yaml`
- **WHEN** 通过子进程分别向 `hooks/pre-tool-guard.mjs` 输入写入 `docs/plans/x.md`、`docs/superplans/y.md`、`openspec/changes/c/proposal.md`、`specrule/.stores/ext/spec.md`、`specrule/stores.lock` 及合法 `specrule/changes/demo/proposal.md` 的工具载荷
- **THEN** 所有与 `auditCompetingPlanDirs` / 只读存储契约匹配的非法写入均被非零退出码拦截，合法 `specrule/changes/` 写入放行（退出码 `0`）。

#### Scenario [S4]: Release 流水线防争抢加固、700 行软预警与 `v0.10.3` 版本元数据同步
- **GIVEN** `.github/workflows/release.yml`、`.github/workflows/ci.yml`、`scripts/check-file-size.mjs` 及版本清单已同步至 `0.10.3`
- **WHEN** 校验工作流配置、`checkFileSizes` 对 720 行文件的软预警行为以及版本锁一致性
- **THEN** `release.yml` 保留三平台 `verify` + `needs: verify` + `wait-for-ci` + `workflow_dispatch` + `concurrency` + `lint:cycles`；`checkFileSizes` 对 720 行文件返回 `ok: true` 且 `warnings.length === 1`；`package.json` 与插件清单一致锁定 `0.10.3` 且 `CHANGELOG.md` 含 `## [0.10.3]`。

### Requirement: `specrule doctor --fix` 安全白名单一键自愈、幂等校验与防绕过边界
`specrule doctor` MUST 默认保持严格只读（未传 `--fix` 时零文件写入），并新增显式 `--fix` 选项执行白名单自愈与修复后强制复检：
1. 允许自动修复的白名单动作仅限两类可逆、幂等、非业务修复：
   - **`adapters-and-hooks`**：修复缺失或 SHA-256 漂移的通用/适配器技能、托管规则/指令块、Claude 托管 Hook 脚本（`.claude/hooks/specrule-*.mjs`）与 `--local` 本地排除块（`.git/info/exclude`），完整遵守 `tool-adapters` `--local` 隐身不变量（严禁修改 `.gitignore` 或任何已被 Git 跟踪的文件）。
   - **`spec-index`**：检测并原子重建缺失、损坏或与 `specrule/specs/*/spec.md` 漂移的 `specrule/spec-index.json`（新增缺失能力、清理已删能力、刷新不变量与关键词），且 MUST 严格保留既有仍在活规范中的 `contractTests` 基线（绝不降低或静默删除契约基线，防 `CONTRACT_TEST_SHRINK`）。
2. `doctor` MUST 识别超期未更新的活跃变更（`staleDays`）并以 `warn` 给出 `specrule abandon` 建议，但 `--fix` MUST 严禁自动删除/归档任何变更目录、竞争计划目录、业务源码或测试文件，严禁执行 `git` 写操作或远程网络抓取。
3. `--fix` MUST 输出修复前后差异（`before -> after`）与幂等性保证（二次执行 `applied` 为空且零写入）；当存在无法自愈的 `fail`（如缺失/损坏 `config.yaml`、`--local` 与已跟踪 `config.yaml` 冲突、规格验证失败或 `block` 模式下的竞争计划目录）时 MUST 保持非零退出码且绝不掩盖错误。

#### Scenario [S1]: 默认只读诊断并精准检出漂移适配器、漂移 Hook 与漂移 `spec-index.json`
- **GIVEN** 仓库已初始化 SpecRule，但 `.claude/skills/specrule-tdd/SKILL.md` 被篡改、`.claude/hooks/specrule-pre-tool-guard.mjs` 被篡改，且 `specrule/spec-index.json` 被删除或损坏
- **WHEN** 运行 `specrule doctor --json`（不传 `--fix`）
- **THEN** 诊断准确报告适配器/Hook 漂移与 `spec-index.json` 异常，且文件系统零写入（篡改与缺失状态保持原样）。

#### Scenario [S2]: `specrule doctor --fix` 一键白名单自愈适配器、Hook 与 `spec-index.json`（保留契约基线）且二次运行严格幂等
- **GIVEN** 仓库存在漂移的适配器技能/托管 Hook，以及缺失新增能力或 `invariants` 漂移但带有既有 `contractTests` 基线的 `specrule/spec-index.json`
- **WHEN** 连续两次运行 `specrule doctor --fix --json`
- **THEN** 第一次执行修复适配器/Hook 与 `spec-index.json`，复检全部转 `ok`（退出码 `0`），输出清晰 `before -> after` 变更记录，且既有活规范的 `contractTests` 基线完整保留未缩水；第二次执行 `applied` 为空（零写入、严格幂等）。

#### Scenario [S3]: `--local` 隐身模式下 `doctor --fix` 严守零跟踪污染与零 `.gitignore` 写入
- **GIVEN** 仓库在 `workflow.localOnly: true` 隐身模式下运行，`.gitignore` 与某托管指令文件已被 Git 跟踪，且 `.git/info/exclude` 排除块被删除、本地未跟踪技能被篡改
- **WHEN** 运行 `specrule doctor --fix --json`
- **THEN** `.git/info/exclude` 与未跟踪本地技能恢复同步，而 `.gitignore` 与所有已被 Git 跟踪的文件内容字节级未变；若 `specrule/config.yaml` 本身已被 Git 跟踪且启用 `localOnly: true`，`doctor --fix` 必须 fail-closed 拒绝写入并返回非零退出码。

#### Scenario [S4]: 黑名单/不可自愈失败项与过期变更绝不误删且绝不掩盖非零退出码
- **GIVEN** 仓库存在竞争计划文件 `docs/plans/rogue.md`（`guardMode: block`）、无效 YAML 的变更或超期活跃变更（`updatedAt` 超过 30 天）
- **WHEN** 运行 `specrule doctor --fix --json`
- **THEN** `docs/plans/rogue.md`、超期活跃变更目录与业务源码均原封不动，`skippedManual` 明确列出需人工处理项，且命令因未解决 `fail` 必须返回非零退出码（`exitCode !== 0`）。

#### Scenario [S5]: `config.yaml` 缺失或损坏时 fail-closed 零写入，且版本锁与 `CHANGELOG.md` 同步至 `v0.10.4`
- **GIVEN** 空目录或 `specrule/config.yaml` 为非法 YAML 语法
- **WHEN** 运行 `specrule doctor --fix --json`
- **THEN** 命令拒绝执行任何写入并返回非零退出码（`applied: []`）；本仓 `package.json` 与插件清单一致锁定 `0.10.4+` 且 `CHANGELOG.md` 包含 `## [0.10.4]`。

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

### Requirement: v0.10.6 npm Official Publishing Readiness, GUI Sandbox Expansion & Zero Soft-Warning Codebase
The system SHALL provide reproducible npm publishing automation with tarball integrity verification, expand the 60-second human-in-the-loop GUI IDE Level-2 sandbox harness to `copilot`, `qoder`, and `lingma`, and keep 100% of `src/` TypeScript modules strictly under the 700-line soft budget with zero runtime circular dependencies.

#### Scenario [S1]: npm OIDC + NPM_TOKEN dual-path release workflow & tarball guard
- **GIVEN** `package.json`, `.github/workflows/release.yml`, and `docs/publishing-npm.md`
- **WHEN** auditing npm publishing readiness and tarball contents
- **THEN** `package.json` declares `"publishConfig": { "access": "public", "provenance": true }`, `release.yml` validates tarball inclusions/exclusions and supports both OIDC Trusted Publishing (`NPM_OIDC_ENABLED`) and `NPM_TOKEN` with `npm view` idempotency, and `docs/publishing-npm.md` documents the setup without prematurely claiming live npm availability in `README.md`.

#### Scenario [S2]: GUI IDE 60s Level-2 sandbox supports copilot, qoder & lingma without corrupting user custom rules
- **GIVEN** `scripts/prepare-ide-level2-sandbox.mjs`
- **WHEN** preparing and verifying isolated sandboxes for `copilot`, `qoder`, and `lingma` (and rejecting unsupported tool IDs)
- **THEN** each sandbox initializes cleanly, SHA-256 locks all managed adapter files, preserves user custom rules intact on `--verify`, and keeps unverified adapters honestly marked `community` in `src/adapters/registry.ts`.

#### Scenario [S3]: Zero >=700-line soft warnings across 100% of src/ with zero circular dependencies and preserved facade exports
- **GIVEN** the refactored `src/` modules (`jvm-probe.ts`, `diff-audit.ts`, `spec-parser.ts`, `csharp-lexer.ts`, `test-counter.ts` and their extracted leaf modules)
- **WHEN** running `npm run lint:size`, `npm run lint:cycles`, and importing all existing exports from `dist/`
- **THEN** `lint:size` reports 0 files `>= 700` lines, `lint:cycles` reports 0 runtime cycles and 0 case mismatches, all legacy exports remain 100% intact, and `v0.10.6` version metadata + `CHANGELOG.md` are synced.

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

### Requirement: 零仓库污染只读交接命令 specrule handoff
`specrule handoff [change-id]` MUST 以严格只读方式汇总活跃变更阶段、任务进度、`evidenceStatus`、`specHash` 与验证指纹新鲜度、活规范不变量、Git 工作区脏文件概览与下一步建议，默认输出至 stdout（支持 `--json` 与 `--temp` 写入系统临时目录），严禁写入仓库目录或修改任何 Git 跟踪文件。

#### Scenario [S1]: handoff 默认输出 stdout 且 --temp 仅写系统临时目录保持仓库零污染
- **WHEN** 在含活跃变更的临时 Git 仓库中运行 `specrule handoff <id> --json` 与 `specrule handoff <id> --temp`
- **THEN** 返回退出码 0，JSON 包含 `changeId`、`phase`、`verificationFreshness`、`specHash`、`invariants`、`nextStep`；`--temp` 输出位于系统 `os.tmpdir()` 下的路径；仓库 `git status --porcelain` 在调用前后完全一致、无任何新增文件

#### Scenario [S2]: handoff 拒绝写入仓库敏感路径并在变更缺失时优雅报错
- **WHEN** 调用 `specrule handoff <id> --out specrule/.stores/leak.md` 或 `.git/leak.md` 或传入不存在的 `change-id`
- **THEN** 均返回非零退出码且不在受保护路径创建任何文件

### Requirement: 跨宿主可选 L1 Git pre-commit 护栏（绝不覆盖用户既有钩子）
`specrule git-guard <install|uninstall|status>` MUST 通过可幂等卸载的托管标记段为普通 Git 仓库安装跨平台 `pre-commit` 守卫（拦截提交 `specrule/changes/*/.probes/*`、`docs/plans/*`、`openspec/changes/*`、`specrule/.stores/*` 与 `specrule/stores.lock`），遇 Husky、自定义 `core.hooksPath` 或非 shell 既有 hook MUST 安全跳过并给出提示，绝不覆盖用户脚本。

#### Scenario [S3]: git-guard 安装后真实拦住 .probes 与冲突目录提交且无损保留既有用户钩子
- **WHEN** 在已有自定义 `#!/bin/sh` `pre-commit` 钩子的仓库执行 `specrule git-guard install`，随后分别暂存并尝试提交 `specrule/changes/c1/.probes/a.test.ts`、`docs/plans/x.md` 及正常 `src/ok.ts`，最后执行 `specrule git-guard uninstall`
- **THEN** 暂存 `.probes/` 与 `docs/plans/` 的 `git commit` 均被 `pre-commit` 拒绝（退出码非 0），正常 `src/ok.ts` 提交成功；`uninstall` 后仅移除托管段并 100% 保留用户原有 `pre-commit` 内容

#### Scenario [S4]: 遇 Husky、自定义 core.hooksPath 或非 shell 钩子时安全跳过绝不覆盖
- **WHEN** 仓库配置了 `core.hooksPath`（如 `.husky`）或既有 `pre-commit` 为 `#!/usr/bin/env python3` 时执行 `specrule git-guard install --json`
- **THEN** 返回明确跳过状态（`skipped`），既有钩子内容字节级不变

### Requirement: PreToolUse 显式可选危险 Git 命令护栏
`workflow.guardDestructiveGit`（默认 `false`）在 `specrule/config.yaml` 显式设为 `true` 时，`hooks/pre-tool-guard.mjs` MUST 拦截高危不可逆 Git 命令（`git reset --hard`、`git clean -fd`/`-f`、`git push --force`/`-f`、`git branch -D`），同时放行安全变体（`git clean -nd`、`git push --force-with-lease`、`git reset --soft`、`git status`）；当 `guardDestructiveGit` 未开启（默认 `false`）时保持 100% 放行零误伤。

#### Scenario [S5]: guardDestructiveGit 默认关闭放行、开启后精准拦截高危 Git 命令并放行安全替代
- **WHEN** 在 `guardMode: block` 仓库中分别测试 `guardDestructiveGit: false`（默认）与 `guardDestructiveGit: true` 下的高危 Git 命令与安全替代命令
- **THEN** 默认关闭时全部放行；开启后 `git reset --hard`、`git clean -fd`、`git push --force`、`git -C sub push -f`、`git branch -D` 均被拦截（`deny` / `--plain` exit 2），而 `git clean -nd`、`git push --force-with-lease`、`git reset --soft` 均放行

### Requirement: Release 流水线 macOS 队列饿死与真实失败权威 fail-closed 分离
`.github/workflows/release.yml` MUST 保持受支持的 `macos-latest` 镜像并将 macOS 验证拆为独立 Job `verify-macos`（`needs: wait-for-ci`、`ref: ${{ needs.wait-for-ci.outputs.target_sha }}`、执行与 Linux/Windows 等价的完整 `typecheck`/`lint:size`/`lint:cycles`/`build`/`npm test`/`doctor`/`validate` 门禁）；`publish` MUST 依赖 `needs: [verify, verify-macos]` 并在任何打包/发布步骤之前执行权威 fail-closed GitHub API 核验（按当前 `GITHUB_RUN_ATTEMPT` 查询 `/jobs?per_page=100` 且带短暂退避重试）：仅在 `verify` 全绿且 `verify-macos` 为 `success`，或精确唯一匹配到 `status === 'completed' && conclusion === 'cancelled' && !runner_name && steps.length === 0` 且 `total_count <= jobs.length` 时允许发布，并在 `release-notes.md` 诚实披露队列未分配状态；任何真实 `failure`、中途超时/取消（`steps.length > 0` 或存在 `runner_name`）、分页截断、非唯一匹配或 API 错误 MUST 严格 `exit 1` 阻断。

#### Scenario [S1]: release.yml 合法拆分 verify 与 verify-macos 且保持完整 3-OS 覆盖与 0.11.2 版本锁
- **WHEN** 解析 `.github/workflows/release.yml`、`package.json` 及四份根插件清单
- **THEN** YAML 解析无错，`verify` 覆盖 `ubuntu-latest`/`windows-latest`、`verify-macos` 覆盖 `macos-latest` 且依赖 `wait-for-ci` 并 checkout `target_sha`，`publish` 声明 `needs: [verify, verify-macos]` 且不使用易丢值的 `outputs.booted`，全部版本号锁死为 `0.11.2`

#### Scenario [S2]: publish 首步权威 API 分类器放行 0 步无 runner 队列取消并严格阻断中途超时、真实失败与分页截断
- **WHEN** 直接执行嵌入在 `.github/workflows/release.yml` `publish` 首步的 Node 分类脚本，分别输入“精确唯一 0 步空 runner 队列取消”正向载荷与“中途 30m 超时（有 runner/steps）”、“真实 failure”、“分页截断（total_count > jobs.length）”、“非唯一/缺失 job”、“仍 in_progress”五类负向载荷
- **THEN** 仅正向载荷返回 `STARVED_CONFIRMED`；全部五类负向载荷分别返回 `RETRY:` 或 `FAIL_CLOSED:`，绝不误放行

### Requirement: publish 条件采用 always() 配合最小排队时长防人工短时取消绕过
`.github/workflows/release.yml` 中 `publish.if` MUST 使用 `always() && needs.verify.result == 'success' && (needs.verify-macos.result == 'success' || needs.verify-macos.result == 'cancelled')`（禁止使用在上游 `cancelled` 时恒为 `false` 的 `!cancelled()`），同时 `macos_gate` 分类器 MUST 额外校验 `completed_at - created_at >= 600000`（>=10 分钟队列超时），对短时人工取消（如 30 秒）或缺失时间戳严格返回 `FAIL_CLOSED:`。

#### Scenario [S1]: publish.if 使用 always() 而非 !cancelled() 且全仓锁定 0.11.3
- **WHEN** 解析 `.github/workflows/release.yml` 与全仓版本清单
- **THEN** `publish.if` 包含 `always() &&` 且不包含 `!cancelled()`，全仓版本锁死为 `0.11.3`

#### Scenario [S2]: macos_gate 放行 15 分钟平台排队取消并严格阻断短时人工取消与无效时间戳
- **WHEN** 向嵌入的 `macos_gate` Node 分类器分别输入 15m01s（901s）零步无 runner 排队取消载荷，以及 30s 短时人工取消、缺少 `created_at`/`completed_at` 两类负向载荷
- **THEN** 901s 平台排队取消返回 `STARVED_CONFIRMED`，30s 短时取消与缺失时间戳均返回 `FAIL_CLOSED:`

### Requirement: Fail-Closed macOS Runner-Acquisition Failure Routing in Release Publish Gate
The release workflow's `publish` job MUST route both `needs.verify-macos.result == 'cancelled'` and `needs.verify-macos.result == 'failure'` into `macos_gate` when `needs.verify.result == 'success'`, so unbooted GitHub runner-acquisition timeouts (where `needs.*.result` evaluates to `'failure'` while the Jobs API reports `conclusion: "cancelled"`, `runner_name: ""`, `steps: []`, and `queuedMs >= 600000`) are verified authoritatively rather than skipped before inspection, while every real macOS build/test failure remains strictly fail-closed.

#### Scenario [S1]: publish.if and macos_gate route verify-macos failure to API gate and sync 0.11.5 manifests
- **WHEN** `.github/workflows/release.yml` and version manifests are inspected for `v0.11.5`
- **THEN** `publish.if` uses `always()` with `needs.verify.result == 'success'` and allows `'success'`, `'cancelled'`, or `'failure'` for `needs.verify-macos.result`
- **AND** `macos_gate` accepts `MACOS_RESULT` in `{"cancelled", "failure"}` before invoking the GitHub Jobs API check (rejecting any other non-success state such as `skipped`), while all plugin/package manifests match `0.11.5`.

#### Scenario [S2]: macos_gate confirms Release #56 runner-acquisition signature and fails closed on real macOS failures
- **WHEN** `macos_gate` classifies GitHub Jobs API payloads for `MACOS_RESULT=failure` or `MACOS_RESULT=cancelled`
- **THEN** a unique completed job with `conclusion === "cancelled"`, empty `runner_name`, `0` steps, and `queuedMs >= 600000` produces `STARVED_CONFIRMED`
- **AND** any real test failure (`conclusion === "failure"`), allocated runner (`runner_name !== ""`), executed step (`steps.length > 0`), short wait (`queuedMs < 600000`), or truncated pagination produces `FAIL_CLOSED`.

### Invariant: 全链路 SDD×TDD 确定性门禁（RED 守恒、唯一 `[Sn]` 追溯、契约测试防删、`strict` 盲探针与 `specHash`）不得被静默绕过，且所有命令与 Hook 必须跨 Windows/macOS/Linux 原生运行。

### Invariant: 确定性验证与指纹缓存绝不可因快速改写、异常配置或前置失败产生假通过或静默状态污染，且全链路 SDD×TDD 既有契约必须 100% 保持兼容。

### Invariant: 零外部原生/WASM 依赖，词法与多语言增强绝不得破坏既有 JS/TS/Python 全部 91 项单测与既有 RED 守恒/契约防删/探针硬上限门禁。

### Invariant: 严禁在仓库根创建 `.specrule/` 隐藏目录；Worktree 与写集编排不得破坏单分支常规 `quick`/`full` 流程，且对脏工作树与合并冲突必须 fail-closed 保护主工作区。

### Invariant: `specrule worktree merge --clean` 绝不得导致 `computeReviewPlan` 绕过 `STRICT` 审查门禁或丢失 `spec-index.json` 路径/契约绑定，且精准合并区间绝不得把无关主分支提交混入当前变更。

### Invariant: `recordRedReceipt` 的切片守卫严禁误伤主工作树或普通开发者 git worktree；`normalizeRepoKey` 严禁在 POSIX/macOS 上盲目 `toLowerCase()` 导致大小写敏感卷跨仓信任键碰撞。

### Invariant: Monorepo 子目录 Git 路径归一化严禁对 `git ls-files` 二次去前缀，严禁因跳过同级包改动而漏审跨包高风险修改，且严禁破坏既有单仓根路径与活规范契约保护。

### Invariant: `updateSpecIndex` 纳入场景追踪测试文件时绝不得绑定不存在的幽灵文件或跨越子项目边界，且 `recordRedReceipt` 在未显式传入测试文件时必须保留既有全量扫描兼容行为。

### Invariant: 风险路径 CamelCase 分词严禁将 `token`/`author`/`clock`/`syntax`/`restore` 误升档；统一 8 语言测试计数严禁把 `describe(` 或跳过用例计为有效测试，且对旧版 `spec-index.json` 必须兼顾零升级误拦与真实删测拦截；非标准 Git 布局守卫严禁误伤主工作树或普通开发者 worktree。

### Invariant: 跨进程文件锁严禁在超时或错误时降级为无锁写或误删他人锁；受控契约迁移严禁向纯 `ADDED` 变更开口子，且基线取值必须严格来自 `spec-index.json`；`specrule-forbid` 护栏对未声明该指令的仓库必须 100% 零影响、零误报，对只读 Store 与基线规则必须防篡改 fail-closed。

### Invariant: 任何升档、能力名归一化、Docstring 追溯、卸载清理与陈旧提示增强都绝不能静默绕过 TDD RED/STRICT 探针门禁、绝不能发生路径穿越或误删用户非受控文件

### Invariant: 审后有界热修绝不能绕过 Stage 1 规格一致性、8 语言测试守恒、RED 回执与护栏门禁，PreToolUse Hook 绝不能因陈旧缓存或路径变体在 `block` 模式下 fail-open

### Invariant: 确定性安全门禁与用户正文不可逆保护

### Invariant: 全链路命令信任、TDD RED 不可逆守恒、适配器路径围栏与零跟随指纹不得在任何 CLI 入口或跨平台文件系统上退化绕过

### Invariant: 零误伤体验优化绝不降低既有安全围栏（零信任拒止、19 项 Y1 防篡改、仓内任意深度软链拦截与 STRICT 探针硬门保持 100% 生效）

### Invariant: 变更基线锚点篡改（`BASELINE_TAMPERED`）、注释/字符串伪造断言、Rust `.expect()` 误计以及 Java `main()` 跳过/删除调用绝不得静默绕过确定性门禁，且归档后 `worktree remove` 不得删除脏工作树或未合并分支（无 `--force`）。

### Invariant: Python `unittest` 点号白名单绝不得放行任意标准库/内置/非测试模块执行、软链或仓外路径逃逸及危险 CLI 参数注入，且纯 Java 计数与负向覆盖补齐绝不得破坏既有 8 语言单测与 `CONTRACT_TEST_SHRINK` 基线。

### Invariant: 普通路径风险升档、Monorepo 提升依赖解析与子目录向上定位绝不得突破 Git 仓库边界或软链 containment，且不得对纯 UI 代码、英文文案、`--json` 输出或既有 `quick`/全量单测产生误伤回归。

### Invariant: ESM 缺失导出放行、安全类 `--defer` 拦截、纯 JDK 断言识别与 `abandon`/`worktree remove` 切片清理均必须严格遵循 fail-closed 原则，不得通过注释/字符串/伪造输出或部分清理失败绕过任何确定性门禁。

### Invariant: 任何 Delta 合并绝不得静默删减活规范 `Invariant`，任何 Windows 长路径 Worktree 清理兜底绝不得删除主树、未登记目录或符号链接目标，任何 RED 诊断优化绝不得放松 `v0.7.1` 外链 `node_modules` 安全拦截，且 `finish` 绝不得静默覆写同指纹有效审查结论。

### Invariant: 确定性安全护栏向后兼容不变量

### Invariant: 纯重构零语义漂移不变量

### Invariant: 确定性安全护栏与向后兼容不变量

### Invariant: 零静默绕过且不破坏既有 4 语言特化与跨平台安全边界
- 新增编译型 `LanguageDriver` 特化 MUST 严格限定为只读单目标过滤参数（`shell: false`、系统 PATH 仓外可执行文件解析），绝不得削弱既有 Vitest / Cargo / Pytest / Go 的信任守卫、`node_modules` 外部符号链接阻断、或跨 Windows/macOS/Linux 原生运行契约。

### Invariant: 单文件 RED 特化绝不绕过 `shell: false` 与 `realpath` 仓库边界校验，且活规范双向护栏（`forbid`/`require`）在注释剥离态执行并严禁作用域覆盖 `specrule/` 或测试文件自身。

### Invariant: 任何编译型自动盲探针严禁修改用户构建文件（`.csproj`/`CMakeLists.txt`）或放宽 `shell: false`，遇到多测试项目歧义、类名冲突或 0 测试通过必须 fail-closed；未获真实 GUI 客户端加载证据绝不将实验性 IDE 适配器标为 `verified`。

### Invariant: JVM 启动器与 Maven 自动探针严禁使用 `shell: true`、严禁无授信执行仓内 `./mvnw`/`./gradlew` 或读取仓内 `.mvn/jvm.config`，所有外部二进制与 JAR 路径必须经 `fs.realpathSync.native` 校验位于系统安装根内且严格在仓库外部；多模块 POM、类名碰撞与 Surefire 0-测试通过必须 fail-closed。

### Invariant:
- 全仓 `src/` 运行时循环依赖数与大小写敏感相对导入错误数 MUST 永久为 `0`（由 `npm run lint:cycles` 在 CI 与 Release 中零依赖强制阻断），且 `.github/workflows/release.yml` 防争抢改造 MUST NOT 删减任何三平台（Ubuntu/macOS/Windows）验收门禁。

### Invariant:
- `specrule doctor --fix` MUST 严格限定白名单范围（仅托管适配器/Hook/排除块同步与保留既有 `contractTests` 基线的 `spec-index.json` 重建），严禁修改业务源码、`tests/`、`.gitignore`（`--local` 下严禁修改任何 Git 已跟踪文件）、竞争计划目录或活跃变更，且绝不绕过任何验证门禁或掩盖剩余 `fail` 退出码。

### Invariant:
- 参数化测试提取与计数 MUST 保守且绝不放水（禁止将 `describe.each`/`skip`/`todo` 计为有效测试）；多模块 `manual-cmd` 建议器与活规范膨胀提醒 MUST 严格只读（绝不自动写入 `config.yaml`、绝不替用户选择模块、绝不删改任何活规范 `Invariant` 或 `contractTests` 基线）。

### Invariant:
- `release.yml` 必须在 npm 未配置凭据时优雅跳过 npm 发布而不阻断 GitHub Release，且绝不允许将 `tests/`、`specrule/` 或 `.git/` 打包进 npm tarball；未通过真机 Level-2 实测的 GUI 适配器绝不升格为 `verified`。

### Invariant: 零原生依赖、零循环依赖与确定性安全守恒

### Invariant: L1 Git 守卫零覆盖且 handoff 绝对只读

### Invariant: 绝不因弹性机制放行任何真实 macOS 失败或中途超时

### Invariant: always() 绝不弱化人工取消与真实失败防线

### Invariant: No Real macOS Test Failure May Ever Bypass Publish Gate
