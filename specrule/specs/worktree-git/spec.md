# Specification: worktree-git

## Requirements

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

### Requirement: Real-Time Symlink-Safe Bounded PreToolUse Hook
`hooks/pre-tool-guard.mjs` SHALL 向上定位仓库根并直接以 `specrule/config.yaml` 为 `guardMode` 实时真源，通过最深已存在祖先 `realpathSync.native` 归一化目标路径（防止 `docs/./plans/`、symlink/junction 绕过且不误拦仓库外路径），并在 stdin 超过 2MB 时于 `block` 模式下显式 fail-closed 提示、于 `warn` 模式下安全告警不崩溃。

#### Scenario [S2]: 实时生效 block 模式、阻断路径归一化/junction 绕过与超限 stdin，同时放行仓库外路径与支持子目录 cwd
- **GIVEN** 刚将 `specrule/config.yaml` 改为 `guardMode: block`（与 `protocol.json` 同时间戳）的仓库，以及子目录 `cwd`、仓库外 `docs/plans/x.md`、规范化变体 `docs/./plans/a.md` / `docs/x/../plans/a.md`、指向 `docs/plans` 的目录符号链接/junction、与 >2MB 超大 stdin
- **WHEN** 分别调用 `hooks/pre-tool-guard.mjs`
- **THEN** 实时按 `block` 拦截仓库内全部冲突路径变体与 junction（含子目录 `cwd` 场景），对 >2MB stdin 在 `block` 模式显式 fail-closed（带清晰 stderr 说明）且 `warn` 模式退出 0，仓库外 `docs/plans/x.md` 放行不误拦

### Requirement: Change Baseline Anchor & Committed Diff Governance
`specrule new` MUST record the repository baseline (`baseSha`, `baseTree`, and local Git ref `refs/specrule/anchors/<change-id>`) so commits made during an active change remain fully visible to `specrule-forbid` guardrails, risk tier classification, contract-test integrity, and test suite delta computation, while failing closed (`BASELINE_TAMPERED`) whenever the anchor is tampered with or unreachable.

#### Scenario [S1]: Mid-change commits cannot bypass guardrails or STRICT tier
- **WHEN** a change is created via `specrule new`, production code violating a `specrule-forbid` rule or touching a security path is committed with `git commit` before running `specrule verify`
- **THEN** `verify` and `computeReviewPlan` MUST include the committed `baseSha..HEAD` diff (and `baseTree..HEAD` after `git commit --amend`), blocking with `GUARDRAIL_VIOLATION` and escalating to `STRICT` instead of reporting 0 changed files.

#### Scenario [S2]: Tampered or broken baseline anchor fails closed
- **WHEN** `baseSha` in `.specrule.yaml` is manually altered away from `refs/specrule/anchors/<id>` (or deleted while the ref exists, or replaced with an unreachable Git object, or drifts from `.red-receipt.json` `baseShaAtRed`)
- **THEN** `verify` / `finish` / `computeReviewPlan` MUST fail closed with `BASELINE_TAMPERED` rather than downgrading review tier or exiting 0; archiving/abandoning the change cleans up `refs/specrule/anchors/<id>` via CAS `update-ref -d`.

### Requirement: Worktree Lifecycle Polish, Probe Tag Deduplication & Store Sync Alias
Worktree CLI MUST accumulate repeated `--touch` flags, support post-archive `worktree remove` cleanup, summarize all active slices in `worktree status <id>`, deduplicate `PROBE_TAG_UNSPECIFIED` entries, and expose `specrule sync --stores`.

#### Scenario [S5]: Worktree repeatable --touch, aggregated slice status, and post-archive remove
- **WHEN** creating a worktree with repeated `--touch f1 --touch f2`, querying `worktree status <id>` without `--slice`, or running `worktree remove <id> --slice a` after the change has been archived
- **THEN** both globs MUST be retained, status MUST summarize all slices (`slices` array in JSON), and post-archive `remove` MUST safely clean up clean merged worktrees/branches (still refusing dirty worktrees without `--force`).

#### Scenario [S6]: PROBE_TAG_UNSPECIFIED single-report deduplication and specrule sync --stores
- **WHEN** a probe references an undeclared tag like `[P1]` or a user runs `specrule sync --stores`
- **THEN** `[P1]` MUST be reported only once per test case in `PROBE_TAG_UNSPECIFIED`, and `specrule sync --stores` MUST sync configured read-only stores identically to `specrule update` (failing cleanly on invalid/missing stores without fallback).

### Requirement: Monorepo Hoisted Vitest Specialization Containment
`parseTrustedBaseRedSpecialization` MUST 在 Git Monorepo 子包中向上至 `gitCtx.repoRoot` 查找提升的 `node_modules/vitest/vitest.mjs`，并校验包身份与 `canonicalRepoRoot` 严格包含，持续阻断仓外软链与同前缀兄弟目录逃逸。

#### Scenario: [S3] Monorepo 子包向上命中仓库根提升的 Vitest 并返回 shell-free 执行元组
- **WHEN** Git 仓根存在 `<repoRoot>/node_modules/vitest/vitest.mjs`（及其 `package.json` `name === "vitest"`），子包 `packages/billing` 已信任 `npx vitest run` 并执行 `npx vitest run tests/invoice.test.ts`
- **THEN** `parseTrustedBaseRedSpecialization` 向上解析到仓库根 `vitest.mjs` 并返回 `{ exe: process.execPath, args: [vitestReal, 'run', 'tests/invoice.test.ts'] }`。

#### Scenario: [S4:security] 仓外软链、同前缀兄弟目录（/repo-evil）、伪造 package.json 与非 Git 父目录一律拒绝
- **WHEN** `vitest.mjs` 软链指向仓外或同前缀兄弟目录 `/repo-evil`，或其相邻 `package.json` 的 `name` 不为 `"vitest"`，或在非 Git 目录中仅父目录存在 `node_modules/vitest`
- **THEN** `parseTrustedBaseRedSpecialization` 返回 `null`（绝不放行未受信任执行）。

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

### Requirement: PreToolUse 只读外部 Store 与分段 Shell 写入护栏
`hooks/pre-tool-guard.mjs` MUST 同时保护冲突计划目录（`docs/plans/`、`docs/superplans/`、`openspec/changes/`）与只读外部规范存储缓存（`specrule/.stores/`、`specrule/stores.lock`），覆盖 `Write`/`Edit`/`MultiEdit`/`NotebookEdit` 路径参数以及按引号感知逻辑分段（`;`/`&&`/`||`/`|`）的 Shell 命令写入汇聚（`>`、`>>`、`>|`、`tee`、`Set-Content`、`Add-Content`、`Out-File`、`New-Item`、`Remove-Item`、`cp`/`mv`/`rm`/`touch`/`mkdir`、`sed -i`、`[IO.File]::Write` 等），同时保证纯只读命令与无重定向写汇聚的 `specrule sync --stores` / `specrule context` 零误报；适配器安装器与 `hooks.json` MUST 将 `PreToolUse` matcher 同步扩展覆盖 `MultiEdit|NotebookEdit|Bash` 与 `run_command`。

#### Scenario: [S5] PreToolUse 只读 Store 与 Shell 分段写入拦截
- **WHEN** `guardMode: block` 下触发 `Edit`/`Write`/`MultiEdit` 修改 `specrule/.stores/org/spec.md` 或 `specrule/stores.lock`，或触发 `Bash` 执行 `echo hi > docs/plans/x.md`、`Set-Content docs/plans/x.md "hi"`、`specrule status; echo x > docs/plans/a.md`、`specrule status > docs/plans/a.md`、`tee specrule/.stores/org/spec.md`
- **THEN** `pre-tool-guard.mjs` MUST 拦截拒绝（deny / exit 2）；而对 `cat specrule/.stores/org/spec.md`、`rg foo docs/plans`、`git status`、`echo ok 2>&1`、`specrule sync --stores`、`specrule context src/a.ts --refresh-stores` MUST 静默放行零误报

### Requirement: 跨机协作基线锚点与异机 Worktree 路径安全降级
当变更在未建立本地 `refs/specrule/anchors/<id>` 的异机环境中检出、且 `.specrule.yaml` 记录的 `baseSha` 因原机 amend/rebase 不可达时，`resolveChangeBaselineDiffRange()` MUST 在确保无法洗白 diff 的前提下安全降级（优先复用可达且非 `HEAD^{tree}` 的 `baseTree`，否则仅当存在指向非当前 `HEAD` 严格祖先的追踪/默认主分支 `merge-base` 时降级并标记 `degradedCrossMachine: true`，同时提供显式 `reanchorChangeBaseline()` 能力）；若本地锚点存在且发生漂移、或 `baseTree === HEAD^{tree}` 企图洗白、或无合法历史基线，MUST 仍以 `BASELINE_TAMPERED` fail-closed 拦截。`resolveMetaWorktreePath()` 遇到异机/跨系统绝对路径（如 Windows 盘符路径落在 POSIX 或 POSIX 根路径落在 Windows，或本机不存在的外部绝对路径）MUST 尝试映射至本地 `<repo>-worktrees/<basename>`，若不存在则安全返回 `null`。

#### Scenario: [S1] 跨机不可达基线安全降级与本地篡改 fail-closed
- **WHEN** 异机检出无本地 `refs/specrule/anchors/<id>` 的分支且 `baseSha` 不可达，但 `.specrule.yaml` 保留了非 `HEAD^{tree}` 的可达历史 `baseTree`（或仓库存在严格祖先 `main` `merge-base`）；同时 `.specrule.yaml` 中 `worktree` 字段记录了跨系统异机绝对路径（如 `/Users/alice/repo-worktrees/chg` 或 `D:\other\repo-worktrees\chg`）
- **THEN** `resolveChangeBaselineDiffRange()` MUST 安全降级返回非空 diff 范围且 `degradedCrossMachine === true`，`resolveMetaWorktreePath()` MUST 安全降级为 `null`（或本机同名已注册 worktree 路径）；而若本地 `refs/specrule/anchors/<id>` 存在却篡改 `baseSha`，或用 `HEAD^{tree}` 冒充 `baseTree` 企图洗白，MUST 仍抛出 `BASELINE_TAMPERED`

### Requirement: 零仓库污染只读交接命令 specrule handoff
`specrule handoff [change-id]` MUST 以严格只读方式汇总活跃变更阶段、任务进度、`evidenceStatus`、`specHash` 与验证指纹新鲜度、活规范不变量、Git 工作区脏文件概览与下一步建议，默认输出至 stdout（支持 `--json` 与 `--temp` 写入系统临时目录），严禁写入仓库目录或修改任何 Git 跟踪文件。

#### Scenario [S1]: handoff 默认输出 stdout 且 --temp 仅写系统临时目录保持仓库零污染
- **WHEN** 在含活跃变更的临时 Git 仓库中运行 `specrule handoff <id> --json` 与 `specrule handoff <id> --temp`
- **THEN** 返回退出码 0，JSON 包含 `changeId`、`phase`、`verificationFreshness`、`specHash`、`invariants`、`nextStep`；`--temp` 输出位于系统 `os.tmpdir()` 下的路径；仓库 `git status --porcelain` 在调用前后完全一致、无任何新增文件

#### Scenario [S2]: handoff 拒绝写入仓库敏感路径并在变更缺失时优雅报错
- **WHEN** 调用 `specrule handoff <id> --out specrule/.stores/leak.md` 或 `.git/leak.md` 或传入不存在的 `change-id`
- **THEN** 均返回非零退出码且不在受保护路径创建任何文件

### Requirement: PreToolUse 显式可选危险 Git 命令护栏
`workflow.guardDestructiveGit`（默认 `false`）在 `specrule/config.yaml` 显式设为 `true` 时，`hooks/pre-tool-guard.mjs` MUST 拦截高危不可逆 Git 命令（`git reset --hard`、`git clean -fd`/`-f`、`git push --force`/`-f`、`git branch -D`），同时放行安全变体（`git clean -nd`、`git push --force-with-lease`、`git reset --soft`、`git status`）；当 `guardDestructiveGit` 未开启（默认 `false`）时保持 100% 放行零误伤。

#### Scenario [S5]: guardDestructiveGit 默认关闭放行、开启后精准拦截高危 Git 命令并放行安全替代
- **WHEN** 在 `guardMode: block` 仓库中分别测试 `guardDestructiveGit: false`（默认）与 `guardDestructiveGit: true` 下的高危 Git 命令与安全替代命令
- **THEN** 默认关闭时全部放行；开启后 `git reset --hard`、`git clean -fd`、`git push --force`、`git -C sub push -f`、`git branch -D` 均被拦截（`deny` / `--plain` exit 2），而 `git clean -nd`、`git push --force-with-lease`、`git reset --soft` 均放行

### Requirement: Dirty-Path Context-Aware Session Handoff and Black-Box Post-Compaction Behavioral Evaluation
`specrule handoff` MUST query living-spec context using dirty working-tree paths and active-change targets (surfacing `activeGuardrails` and `contextHint`), and the repository MUST ship a zero-network black-box CLI post-compaction behavioral evaluation (`scripts/eval-post-compaction.mjs`) verifying survival across 5 adversarial post-compaction traps with zero false positives.

#### Scenario [S3]: Post-split context-aware handoff recall of dirty-file invariants and guardrails
- **WHEN** a bloated living spec has been split into domain capabilities and a workspace has dirty files belonging to a newly split target capability
- **THEN** `specrule handoff --json` passes those dirty paths into `querySpecContext`, surfacing the newly split capability's invariants, active `specrule-forbid`/`specrule-require` guardrails, and a concrete `contextHint` command without modifying workspace files.

#### Scenario [S4]: Black-box CLI post-compaction evaluation across 5 adversarial scenarios with zero false positives
- **WHEN** `node scripts/eval-post-compaction.mjs --json` executes real `specrule` CLI subprocesses across isolated Git repos simulating post-`/compact` resumption
- **THEN** all 5 scenarios (RED assertion weakening/skip block, dual-change `specHash` isolation, post-split `handoff`+`context`+`specrule-forbid` recall, post-split `CONTRACT_TEST_SHRINK` survival, and unverified direct `finish` block) pass both negative block checks and positive clean-implementation controls with `falsePositives === 0`.

### Invariant: 全链路 SDD×TDD 确定性门禁（RED 守恒、唯一 `[Sn]` 追溯、契约测试防删、`strict` 盲探针与 `specHash`）不得被静默绕过，且所有命令与 Hook 必须跨 Windows/macOS/Linux 原生运行。

### Invariant: 严禁在仓库根创建 `.specrule/` 隐藏目录；Worktree 与写集编排不得破坏单分支常规 `quick`/`full` 流程，且对脏工作树与合并冲突必须 fail-closed 保护主工作区。

### Invariant: `specrule worktree merge --clean` 绝不得导致 `computeReviewPlan` 绕过 `STRICT` 审查门禁或丢失 `spec-index.json` 路径/契约绑定，且精准合并区间绝不得把无关主分支提交混入当前变更。

### Invariant: `recordRedReceipt` 的切片守卫严禁误伤主工作树或普通开发者 git worktree；`normalizeRepoKey` 严禁在 POSIX/macOS 上盲目 `toLowerCase()` 导致大小写敏感卷跨仓信任键碰撞。

### Invariant: Monorepo 子目录 Git 路径归一化严禁对 `git ls-files` 二次去前缀，严禁因跳过同级包改动而漏审跨包高风险修改，且严禁破坏既有单仓根路径与活规范契约保护。

### Invariant: 风险路径 CamelCase 分词严禁将 `token`/`author`/`clock`/`syntax`/`restore` 误升档；统一 8 语言测试计数严禁把 `describe(` 或跳过用例计为有效测试，且对旧版 `spec-index.json` 必须兼顾零升级误拦与真实删测拦截；非标准 Git 布局守卫严禁误伤主工作树或普通开发者 worktree。

### Invariant: 审后有界热修绝不能绕过 Stage 1 规格一致性、8 语言测试守恒、RED 回执与护栏门禁，PreToolUse Hook 绝不能因陈旧缓存或路径变体在 `block` 模式下 fail-open

### Invariant: 变更基线锚点篡改（`BASELINE_TAMPERED`）、注释/字符串伪造断言、Rust `.expect()` 误计以及 Java `main()` 跳过/删除调用绝不得静默绕过确定性门禁，且归档后 `worktree remove` 不得删除脏工作树或未合并分支（无 `--force`）。

### Invariant: 普通路径风险升档、Monorepo 提升依赖解析与子目录向上定位绝不得突破 Git 仓库边界或软链 containment，且不得对纯 UI 代码、英文文案、`--json` 输出或既有 `quick`/全量单测产生误伤回归。

### Invariant: ESM 缺失导出放行、安全类 `--defer` 拦截、纯 JDK 断言识别与 `abandon`/`worktree remove` 切片清理均必须严格遵循 fail-closed 原则，不得通过注释/字符串/伪造输出或部分清理失败绕过任何确定性门禁。
