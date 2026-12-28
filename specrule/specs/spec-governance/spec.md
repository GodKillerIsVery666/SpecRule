# Specification: spec-governance

## Requirements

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

### Requirement: Symlink & Junction Containment for Adapter Installation
`installToolAdapters` 在创建目录、写入技能/命令/Hook/规则/指令/协议清单及 `.gitignore` 前 MUST 逐级校验路径无符号链接/Junction 且真实路径严格位于 `projectRoot` 内。

#### Scenario [S3]: 阻断指向仓外的符号链接或 Windows Junction 适配器写入
- **GIVEN** 仓库内 `.claude` 或 `.agents` 是指向仓库外部受害目录的符号链接或 Windows Junction
- **WHEN** 执行 `specrule init --tools claude --yes` 或 `installToolAdapters()`
- **THEN** 引擎在写入前抛出 `ADAPTER_SYMLINK_ESCAPE` 并以非 0 退出，外部受害目录保持零新增与零修改；合法仓内目录及指向仓内规范目录的 `--symlink` 技能软链正常安装。

### Requirement: Sanitized Config Normalization & Prototype Pollution Defense
`loadConfig()` / `createDefaultConfig()` MUST 过滤所有非法数值（如负数/NaN `staleDays`、`idleTimeoutMs`、`maxTimeoutMs`）并递归剥离 `__proto__`/`constructor`/`prototype` 键。

#### Scenario [S5]: 负值 `staleDays` 与 YAML 原型污染键不泄漏到配置对象
- **GIVEN** `specrule/config.yaml` 包含 `workflow.staleDays: -5`、`verification.idleTimeoutMs: -100`、`maxTimeoutMs: NaN` 及 `__proto__` 块
- **WHEN** 调用 `loadConfig()`
- **THEN** `config.workflow.staleDays` 为 `undefined`（绝不为 `-5`），超时回退安全默认值，且 `Object.prototype` 及返回对象无污染属性。

### Requirement: Bounded Ancestor Symlink Check for Managed Blocks
`managed-block.ts` 的 `assertNotSymlinkTarget` MUST 仅校验目标文件相对于 `boundaryRoot`（或独立调用时的安全容器根 / Git 仓库根）之下的路径段，绝不因仓库之上的系统软链（如 macOS `/var -> /private/var`、`/tmp`）或用户工作区挂载软链误报失败，同时继续拦截仓库内任意深度的祖先符号链接或 Junction。

#### Scenario [S1]: 放行仓库之上的系统/工作区祖先软链并继续拦截仓库内深层祖先软链
- **GIVEN** 仓库位于符号链接/Junction 祖先目录（模拟 macOS `/var -> /private/var`）之下
- **WHEN** 向该仓库根目录或常规子目录调用 `upsertManagedBlockFile` / `installToolAdapters`
- **THEN** 正常成功写入；而当仓库内部任意深度（如 4 层以上 `a/b/c/d/CLAUDE.md`）存在指向仓外的软链/Junction 时仍然硬拒绝且零外部写入。

### Requirement: Git-Bounded Subdirectory SpecRule Root Discovery
非 `init`/`uninstall`/`tools` 命令在未显式传入 `options.cwd` 时 MUST 在当前 Git 仓库边界内自动向上定位最近的非软链 `specrule/config.yaml`，并仅向 `stderr` 输出一次根目录提示以保持 `--json` `stdout` 纯净。

#### Scenario: [S5] Git 仓内子目录与 Monorepo 子包内嵌目录自动定位最近根且不污染 JSON 输出
- **WHEN** 在已初始化仓库的 `specrule/changes/<id>/` 或 Monorepo 子包 `packages/billing/src/` 子目录运行 `specrule status --json` 或 `specrule validate`
- **THEN** 命令自动定位到最近的 `specrule/config.yaml` 所在目录并成功执行，`stdout` 保持合法纯 JSON，向上解析提示仅输出至 `stderr`。

#### Scenario: [S6:security] 非 Git 目录、Monorepo 未初始化兄弟包、软链 specrule 及 init 命令绝不上溯
- **WHEN** 在非 Git 目录（即使父目录存在 `specrule/config.yaml`）、Monorepo 兄弟包 `packages/other/`（上层至 `.git` 根均无 `specrule/config.yaml`）、软链 `specrule/config.yaml`，或执行 `specrule init` / 显式传入 `options.cwd` 时
- **THEN** 绝不越界向上解析，`packages/other/` 仍报告未初始化，`init` 严格在当前目录执行。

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

### Requirement: CI 单文件行数硬守卫（防巨型文件回潮）
仓库 MUST 提供确定性行数检查脚本 `scripts/check-file-size.mjs` 并接入 CI 工作流（`.github/workflows/ci.yml` 与 `package.json#scripts.lint:size`）：五大拆解后模块及其全部子模块与新增文件 MUST 严格 `<=800` 行；其余未拆存量文件 MUST 受只降不升棘轮上限约束；超限时脚本 MUST 以非零退出码阻断 CI 并输出精准超限文件路径与行数。

#### Scenario: [S2] 单文件行数检查通过与超限阻断
- **WHEN** 在完成拆解的仓库执行 `node scripts/check-file-size.mjs`
- **THEN** MUST 返回退出码 `0`（五大拆解模块及其全部子模块均 `<=800` 行）；当以临时目录或超限测试文件（如 850 行 `.ts` 文件）调用 `checkFileSizes()` 时 MUST 返回失败并列出超限文件路径与实际行数

### Requirement: 非 src 目录项目语言探测
当无显式测试命令线索且无顶层构建清单时，`detectProjectProbeLang()` MUST 除 `src/` 外一并扫描仓库根目录源码文件、Go 惯例目录（`cmd/`、`pkg/`、`internal/`）、Unity `Assets/Scripts/` 及 `lib/`/`app/`/`packages/`（跳过 `.git`/`node_modules`/`tests`/`scripts`/`specrule` 等非生产目录），防止合法非 `src/` 项目被误判回退为 `'js'`。

#### Scenario: [S2] 非 src 布局（Go cmd/pkg、Unity Assets/Scripts、根目录 Python）准确探测
- **WHEN** 在无构建清单且未配置 `testCommand` 的临时项目中分别仅放置 `cmd/server/main.go`、`Assets/Scripts/Player.cs`、`app.py`（根目录）
- **THEN** `detectProjectProbeLang()` MUST 分别准确返回 `'go'`、`'csharp'`、`'python'` 而非误回退 `'js'`

### Requirement: 适配器诚实成熟度分层标识
`specrule tools --json` MUST 在保留 `maturity: 'verified' | 'community'` 向后兼容的同时输出显式 `experimental: boolean` 字段（4 个已实测核心工具为 `false`，20 个未真机实测社区适配器为 `true`），并在 CLI 与中英文 README 中清晰标注“4 个已真机验证（`verified`）+ 20 个实验性社区适配（`experimental / unverified`）”。

#### Scenario: [S5] 适配器 CLI 与 README 诚实标注 experimental 状态
- **WHEN** 执行 `specrule tools --json` 及核查 `README.md`、`README_en.md`
- **THEN** `claude`/`codex`/`antigravity`/`universal` MUST 返回 `maturity: "verified", experimental: false`，其余 20 个适配器 MUST 返回 `maturity: "community", experimental: true`，且双语 README MUST 明确区分 4 个已验证核心与 20 个实验性社区适配

### Requirement: 双向作用域活规范机械护栏
`src/core/spec-guardrails.ts`（由 `spec-index.ts` 重导出）MUST 支持 `<!-- specrule-forbid: /regex/flags [in <glob>] | reason -->` 可选路径限定与 `<!-- specrule-require: /regex/flags in <glob> | reason -->` 正向必含契约，同时保持基线防篡改（`FORBID_RULE_TAMPER` / `REQUIRE_RULE_TAMPER`）与 ReDoS/非法作用域拦截（`FORBID_INVALID_RULE` / `REQUIRE_INVALID_RULE`）。

#### Scenario [S3]: 作用域内正向/负向护栏精准拦截且不误伤无关模块、抗注释伪造与抗基线删改
- **GIVEN** 活规范声明 `specrule-forbid: /eval\(/ in src/rules/**` 与 `specrule-require: /ERR_TENANT_REQUIRED/ in src/users/**`
- **WHEN** 变更修改 `src/users/export.mjs` 缺失该错误码或仅写在注释中，或修改无关文件 `src/other/foo.mjs`，或删改基线 `specrule-require` 规则，或声明无作用域/越界/`specrule/**`/`tests/**` 的非法 `specrule-require`
- **THEN** 命中作用域缺失或注释伪造报 `REQUIRE_VIOLATION`，无关模块零误报，删改基线报 `REQUIRE_RULE_TAMPER`，非法作用域或 ReDoS 报 `REQUIRE_INVALID_RULE`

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

### Requirement: 跨宿主可选 L1 Git pre-commit 护栏（绝不覆盖用户既有钩子）
`specrule git-guard <install|uninstall|status>` MUST 通过可幂等卸载的托管标记段为普通 Git 仓库安装跨平台 `pre-commit` 守卫（拦截提交 `specrule/changes/*/.probes/*`、`docs/plans/*`、`openspec/changes/*`、`specrule/.stores/*` 与 `specrule/stores.lock`），遇 Husky、自定义 `core.hooksPath` 或非 shell 既有 hook MUST 安全跳过并给出提示，绝不覆盖用户脚本。

#### Scenario [S3]: git-guard 安装后真实拦住 .probes 与冲突目录提交且无损保留既有用户钩子
- **WHEN** 在已有自定义 `#!/bin/sh` `pre-commit` 钩子的仓库执行 `specrule git-guard install`，随后分别暂存并尝试提交 `specrule/changes/c1/.probes/a.test.ts`、`docs/plans/x.md` 及正常 `src/ok.ts`，最后执行 `specrule git-guard uninstall`
- **THEN** 暂存 `.probes/` 与 `docs/plans/` 的 `git commit` 均被 `pre-commit` 拒绝（退出码非 0），正常 `src/ok.ts` 提交成功；`uninstall` 后仅移除托管段并 100% 保留用户原有 `pre-commit` 内容

#### Scenario [S4]: 遇 Husky、自定义 core.hooksPath 或非 shell 钩子时安全跳过绝不覆盖
- **WHEN** 仓库配置了 `core.hooksPath`（如 `.husky`）或既有 `pre-commit` 为 `#!/usr/bin/env python3` 时执行 `specrule git-guard install --json`
- **THEN** 返回明确跳过状态（`skipped`），既有钩子内容字节级不变

### Requirement: Fail-Closed macOS Runner-Acquisition Failure Routing in Release Publish Gate
The release workflow's `publish` job MUST depend solely on `verify` (`needs: [verify]`) so GitHub Actions's infrastructure runner-acquisition cancellation of `verify-macos` cannot silently skip `publish`, and MUST execute a fail-closed polling `macos_gate` first step that polls the GitHub Attempt Jobs API until `verify-macos` completes — proceeding ONLY on `MACOS_PASSED` (`conclusion === "success"`) or `STARVED_CONFIRMED` (`conclusion === "cancelled"`, empty `runner_name`, `0` steps, `queuedMs >= 600000`, complete pagination) and aborting fail-closed on any real macOS failure, mid-run cancel, short cancel, or timeout.

#### Scenario [S6]: Polling macos_gate passes on real macOS success or confirmed starvation and fails closed on every real failure
- **WHEN** `release.yml`'s `publish` job runs after `verify` succeeds
- **THEN** `publish.needs` equals `['verify']` (without `!cancelled()` or `verify-macos` skip cascade), and `macos_gate` polls `/attempts/${GITHUB_RUN_ATTEMPT}/jobs?per_page=100` returning `MACOS_PASSED` on `conclusion === "success"`, `STARVED_CONFIRMED` on confirmed 10m+ unbooted runnerless cancellation, and `FAIL_CLOSED` on every failure, mid-run cancel, short cancel, or timeout.

### Requirement: Split-Aware Baseline Guardrail Conservation
`checkForbidGuardrails` MUST permit a baseline `specrule-forbid` / `specrule-require` rule from `HEAD` or change anchor to migrate cleanly into another real, valid living spec file (`specrule/specs/<cap>/spec.md`, non-symlink inside repository, containing at least one `### Requirement:`) when executed with the same `kind`, same regex pattern & normalized flags, and a monotonically equal-or-broader scope, while keeping `git ls-tree -c core.quotepath=false` for CJK capability names.

#### Scenario [S1]: Uncommitted lossless split preserves migrated guardrails without tamper false positive
- **WHEN** a living spec with `specrule-forbid` is split via `specrule sync --split` into a new domain without committing first and `checkForbidGuardrails` runs
- **THEN** the migrated rule is recognized as conserved & compiled from the new living spec, producing zero `FORBID_RULE_TAMPER` false positives (including CJK capability paths).

#### Scenario [S2]: Guardrail tamper bypass attempts fail closed
- **WHEN** a baseline guardrail is deleted, moved into a fenced code block, narrowed in scope, placed into a requirement-less shell spec, or linked via a symlinked `spec.md`
- **THEN** `checkForbidGuardrails` MUST reject the workspace with `FORBID_RULE_TAMPER` or `REQUIRE_RULE_TAMPER`.

### Requirement: Fail-Closed RiskGlobs Configuration Validation
`loadConfigSafe` MUST normalize flat `string[]` and deprecated single-key `{ strict: string[] }` forms of `workflow.riskGlobs` (emitting a deprecation warning for the object form) and MUST record `configErrors` for any malformed `riskGlobs` shape so `doctor`, `validateAll`, `computeReviewPlan`, `verify`, and `finish` fail closed instead of silently downgrading `strict` to `light`.

#### Scenario [S3]: Single-key strict object upgrades cleanly while malformed riskGlobs fail closed
- **WHEN** `specrule/config.yaml` defines `workflow.riskGlobs: { strict: ["packages/api/src/quota.mjs"] }`
- **THEN** `loadConfigSafe` normalizes it to `["packages/api/src/quota.mjs"]` with a deprecation warning and `computeReviewPlan` classifies touches to that file as `strict`.
- **AND WHEN** `workflow.riskGlobs` has unknown keys, non-array values, empty items, or NUL bytes
- **THEN** `loadConfigSafe` reports `configErrors`, `doctor` fails, `validateAll` emits `INVALID_CONFIG`, and `computeReviewPlan` throws `INVALID_CONFIG`.

### Requirement: Subdirectory Command Root Closure and Scoped L1 Probes Guard
`handoff`, `git-guard`, and `tools` MUST resolve the nearest Git-bounded SpecRule root via `resolveCommandProjectRoot()` (keeping `init` and `uninstall` bound to explicit cwd), and `git-guard` MUST block both `specrule/changes/<id>/.probes` and repository-root `.probes/` directories without false-positively blocking a root `.probes` file or nested package `.probes/` directories.

#### Scenario [S4]: Monorepo subdirectory root resolution and command allowlist guard
- **WHEN** `specrule handoff --json`, `specrule git-guard status --json`, or `specrule tools --json` runs inside a Monorepo subdirectory such as `packages/api`
- **THEN** each command resolves the repository root cleanly with valid JSON stdout, and every `src/commands/*.ts` entry outside the explicit `init`/`uninstall` allowlist invokes `resolveCommandProjectRoot`.

#### Scenario [S5]: Git guard blocks root and change probes directories with idempotent upgrade
- **WHEN** `git-guard` is installed on a repository with an existing POSIX `pre-commit` hook or an older managed block
- **THEN** staged files under `.probes/...` and `specrule/changes/<id>/.probes/...` are blocked, a plain `.probes` file or `packages/sub/.probes/x` is allowed, and the user's original `pre-commit` logic still runs.

### Requirement: High-Discoverability CLI Diagnostics and Stdin Split Plan
`doctor` `SPEC_BLOAT` advisories, `update --dry-run` text summaries, `protocol.ts` / `specrule-using/SKILL.md` quick references, and `sync --split` diagnostics MUST surface actionable commands directly while preserving strict repository-boundary path validation and supporting `--plan -` stdin input.

#### Scenario [S6]: Actionable SPEC_BLOAT, dry-run skipped file listing, and compact protocol quick-ref
- **WHEN** `doctor` detects `SPEC_BLOAT` or `update --dry-run` skips locally modified files
- **THEN** `doctor` prints `specrule sync --split-plan <cap>`, `update --dry-run` text lists exact `skippedModified` paths, and `renderManagedInstructionBody` + `skills/specrule-using/SKILL.md` expose `handoff`, `update --dry-run`, `git-guard install`, and `sync --split-plan` concisely.

#### Scenario [S7]: Split plan rejects out-of-repo temp paths with guidance and accepts stdin
- **WHEN** `specrule sync --split <cap> --plan <external-temp-file>` is invoked
- **THEN** it fails closed with actionable in-repo / `--plan -` guidance, while `--plan -` reads the split plan from stdin safely and `SPLIT_EMPTY_SOURCE` / `SPLIT_INVARIANT_MISSING` errors include concrete remediation steps.

#### Scenario [S8]: RED output classifier ignores camelCase property mentions like `.parseError` in code frames
- **WHEN** a failing RED test code frame contains `expect(compat.parseError).toBeNull()` alongside a real `AssertionError`
- **THEN** `classifyRedOutput` classifies it as `strong` instead of falsely rejecting it as `SyntaxError/ParseError`, while still rejecting genuine runtime `SyntaxError:` / `ParseError:` / `Unexpected token` failures.

### Requirement: Bounded Non-Busy Stdin Backoff for Split Plan
`readStdinBounded` in `src/core/spec-split/validator.ts` MUST NOT busy-spin on non-blocking `EAGAIN`/`EINTR` reads; it MUST apply bounded exponential backoff sleep and enforce a deterministic total deadline (`INVALID_SPLIT_PLAN` on timeout) while keeping strict size, fatal UTF-8, and BOM stripping guarantees.

#### Scenario [S1]: Non-blocking EAGAIN retries with backoff and fails closed on deadline
- **WHEN** stdin read repeatedly yields `EAGAIN` before succeeding or exceeds the configured timeout budget
- **THEN** `readStdinBounded` backs off cleanly instead of busy-spinning, succeeds if data arrives within budget, and throws `INVALID_SPLIT_PLAN` on timeout.

### Requirement: Default-English Thinking Protocol and Explicit Design Boundaries
`renderLanguageProtocol` in `src/core/protocol.ts` MUST keep internal thinking/reasoning summaries in English by default unless explicitly requested otherwise by the user, while keeping all user-facing outputs aligned with the configured user language; `README.md`, `README_en.md`, and `SECURITY.md` MUST transparently document SpecRule's 4 engineering boundaries (lexical/regex guardrails vs AST audit, multi-module `manual-cmd`, fail-closed `CONTRACT_TEST_SHRINK`, and L0/L1/L2 enforcement tiers).

#### Scenario [S2]: Thinking stays English by default while user-facing outputs stay localized
- **WHEN** `renderLanguageProtocol('zh-CN')` or `renderLanguageProtocol('auto')` is rendered
- **THEN** it specifies English by default for internal thinking/reasoning unless the user explicitly requests switching, while requiring Simplified Chinese / user language consistency across all user-facing outputs.

#### Scenario [S3]: Bilingual READMEs and SECURITY.md publish transparent engineering boundaries
- **WHEN** `README.md`, `README_en.md`, and `SECURITY.md` are inspected
- **THEN** all three clearly state that zero-dependency lexers are deterministic drift guards rather than AST/control-flow security auditors, multi-module compiled projects use `manual-cmd`, non-parameterized contract test reductions require explicit migration directives, and L0/L1/L2 tiers (including Husky manual hook snippet) are explicitly distinguished.

### Requirement: Sub-Minute Default Test Loop, Decoupled Registry Tests, Node 24 CI Actions & Residual Micro-Hardening
`package.json` MUST expose `test:heavy` and `test:all` so default `npm test` excludes the two multi-minute soak suites while CI/Release still run both `npm test` and `npm run test:heavy` on Node 24-native `actions/*@v5`; historical adapter-promotion tests MUST assert capability invariants dynamically instead of hardcoding mutable global verified counts; and `output-classifier.ts`, `spec-guardrails.ts` summaries, and `update.ts` text output MUST close the 3 v96 non-blocking hardening notes.

#### Scenario [S4]: Fast default test scripts, full CI/Release coverage on Actions v5, and decoupled adapter assertions
- **WHEN** `package.json`, `.github/workflows/ci.yml`, `.github/workflows/release.yml`, and historical adapter tests are audited
- **THEN** `package.json` defines `test:heavy` and `test:all`, CI/Release run `npm test` + `npm run test:heavy` with `actions/checkout@v5`, `actions/setup-node@v5`, and `actions/cache@v5`, and historical promotion tests derive counts dynamically from `TOOL_ADAPTERS`.

#### Scenario [S5]: Residual v96 micro-hardening (dotted inline SyntaxError, safe guardrail summaries, and non-dry-run configWarnings)
- **WHEN** `classifyRedOutput` sees an inline `AssertionError: builtins.SyntaxError: bad`, `collectActiveGuardrailSummaries` scans a repo with `.hidden` or symlinked specs, or `runUpdateCommand` runs non-dry-run with deprecated `riskGlobs: { strict: [...] }`
- **THEN** `classifyRedOutput` returns `invalid`, `collectActiveGuardrailSummaries` skips `.hidden`/symlinked specs via `readSafeLivingSpecMarkdown`, and `runUpdateCommand` surfaces the deprecation warning in text output too.

### Requirement: Trusted Package-Manager Unwrap, Pytest/Cargo Workspace RED Specialization, and Bare-Source-File Execution Ban
`diagnoseTrustedBaseRedSpecialization` and `synthesizeBareTestFileRedTokens` MUST safely unwrap trusted `npm`/`pnpm`/`yarn`/`bun test` commands when in-repo non-symlink `package.json#scripts.test` is strictly `vitest run`, `jest`, or `node --test` (zero extra args or shell metacharacters); MUST allow read-only `pytest` output flags (`-q`/`--quiet`/`-v`/`--verbose`/`-s`/`-x`/`--no-header`/`--tb=<auto|long|short|line|native|no>`) in both base and scoped commands; and MUST support Cargo workspace `-p <pkg>` and `crates/<pkg>/tests/<stem>.rs` targets verified inside the repo without symlinks. When `--test` receives an unexpanded bare source/test file path, `specrule verify --red` MUST fail closed with `RED_RECEIPT_INVALID` (even with `--trust`), MUST NEVER emit a `Fix:` suggesting `--red --trust --test "<file>"`, and `skills/specrule-execute/SKILL.md` + `phase-brief.ts` MUST document `--test "<targeted test command>"`.

#### Scenario [S1]: Trusted npm test / pytest -q / Cargo workspace specialize without --trust while bare source files are hard-blocked
- **WHEN** a repo trusts `npm test` (backed by `"vitest run"`), `pytest -q`, or `cargo test -p globset` and runs targeted RED specialization, OR passes an unexpanded bare source file path (e.g. `src/app.py` or `tests/foo.py` with an unsupported base command) with or without `--trust`
- **THEN** valid `npm test` / `pytest -q` / Cargo workspace targets specialize safely with `shell: false`, while unexpanded bare source files are rejected with `RED_RECEIPT_INVALID` and zero `--trust` fix suggestions (never recorded as `weak` RED).

### Requirement: Cold-Start Toolchain Availability Probe in Init and Doctor
`specrule init` MUST check local availability before writing optional `ruff check .` or `cargo clippy --all-targets` into `specrule/config.yaml` (omitting missing binaries with a clear notice, and printing a read-only `.venv` hint without writing local venv paths into shared `config.yaml`), while keeping `detectProjectVerificationCommands(root)` backward-compatible; `specrule doctor` MUST inspect configured `verification.{test,lint,build}Command` executables via fixed read-only probes and emit a `warn` (`!`) status when a configured binary (including `cargo clippy`) is unavailable.

#### Scenario [S2]: Init omits missing optional linters with notices and doctor warns on missing configured binaries
- **WHEN** `init` runs on a repo whose optional linter binary (`ruff` or `cargo clippy`) is absent or whose Python `.venv` holds `pytest`, or `doctor` inspects a config referencing an unavailable executable
- **THEN** `init` skips the missing linter with a clear hint (and never writes `.venv` paths into `config.yaml`), and `doctor` reports a `warn` check identifying the missing binary rather than false-green health.

### Requirement: Monorepo Lazy Summary Fingerprinting and Per-Call Directory Prefix Memoization
`getChangeSummary` MUST skip `computeWorkspaceFingerprint` and `computeArtifactsFingerprint` when neither `evidence.md` nor a recorded review exists, `runNewCommand` MUST reuse `card.summary` without calling `getChangeSummary` twice, and `computeWorkspaceFingerprint` MUST memoize verified intermediate ancestor directories strictly in-memory per invocation (never caching leaf files, never persisting to disk, and always preserving symlink/outside-repo rejection bit-for-bit).

#### Scenario [S3]: Lazy summary avoids fingerprint scans on fresh changes and per-call directory memoization is bit-for-bit equivalent
- **WHEN** `getChangeSummary` runs on a fresh change without evidence/review, OR `computeWorkspaceFingerprint` hashes a workspace containing nested directories, symlinked files, and symlinked directories
- **THEN** fresh summaries avoid unnecessary workspace scans and memoized `computeWorkspaceFingerprint` produces bit-for-bit identical digests to unmemoized traversal while still blocking symlinked directories and external targets.

### Requirement: Unambiguous Capability Naming and Pure-Numeric Rejection
`sanitizeCapabilityName` MUST reject pure-numeric strings (`/^\d+$/`) with `INVALID_CAPABILITY_NAME` so models cannot accidentally create `specs/300/` or `specs/40/` from `-c <cap>`, and managed protocol templates MUST spell out `--capability <name>`.

#### Scenario [S4]: Pure-numeric capability names are rejected and protocol templates use --capability
- **WHEN** `sanitizeCapabilityName('300')` or `sanitizeCapabilityName('40')` is called, or `renderManagedInstructionBody` renders protocol instructions
- **THEN** pure-numeric names throw `INVALID_CAPABILITY_NAME` (while alphanumeric names like `v2` and CJK names stay valid), and managed instructions reference `--capability <name>` instead of `-c <cap>`.

### Requirement: Content-First C# Test Project Detection Excluding BenchmarkDotNet
`multimodule-advisor.ts` MUST prioritize `.csproj` content evidence over filename heuristics when classifying C# test projects and MUST exclude `BenchmarkDotNet` / non-test executable benchmark projects (e.g. `FluentValidation.Tests.Benchmarks.csproj`) so single-test-project solutions are not falsely downgraded to `manual-cmd`.

#### Scenario [S5]: BenchmarkDotNet .csproj is excluded from C# multi-project manual-cmd candidates
- **WHEN** a C# `.sln` workspace contains one real test project (`Microsoft.NET.Test.Sdk` + `xunit`) and one `*.Tests.Benchmarks.csproj` referencing `BenchmarkDotNet` without test packages
- **THEN** `detectMultiModuleManualProbeAdvice` does NOT treat the benchmark project as a test project and returns `detected: false`.

### Requirement: Opt-In Husky Support for L1 Git Guard
`specrule git-guard install` without `--husky` MUST keep its existing conservative skip behavior on Husky repositories; `specrule git-guard install --husky` MUST explicitly validate that `.husky` and `.husky/pre-commit` reside inside the repository without symlinks (supporting both Husky v8 shebang and Husky v9 shebangless hooks), idempotently install/update the managed guard block, surface `active` in `git-guard status`, and cleanly remove the block on `git-guard uninstall` without deleting existing user hook commands.

#### Scenario [S6]: Opt-in --husky installs, reports active status, blocks forbidden commits, rejects symlinks, and uninstalls cleanly
- **WHEN** a Husky v9 repo runs `git-guard install` (default), then `git-guard install --husky`, then `git-guard status`, then `git-guard uninstall`, OR when `.husky/pre-commit` is a symlink
- **THEN** default install skips safely, `--husky` installs idempotently preserving `npx lint-staged`, `status` reports `active`, `uninstall` removes only the managed block keeping user commands intact, and symlinked `.husky` or `.husky/pre-commit` is rejected fail-closed.

### Requirement: MCP 不可自愈终态交接协议（W2-UX-01）
`specrule mcp` 必须死守盲探针隔离（不暴露 `specrule_probe`），并在 `PROBE_EVIDENCE_REQUIRED`、`NO_VERIFY_COMMANDS`、信任门禁及缺 `testCommand` 的 `RED_RECEIPT_INVALID` 等无法通过纯 MCP 重试解决的阻断错误中返回结构化交接元数据（`mcpActionable: false`，探针门另带 `mcpNoProbeExecution: true`）与明确的禁止重试/终端交接 `next` 指引；`QUICK_ESCALATION_REQUIRED` 与 `QUICK_BOUNDARY_CHECK_REQUIRED` 必须返回清晰的 MCP 专属后续指引；`specrule_finish` 工具描述必须明示 STRICT 探针需由终端或独立盲审子代理执行。

#### Scenario [S1]: 纯 MCP 命中 STRICT 盲探针门禁与同族阻断码时返回清晰终态交接
- **WHEN** `specrule_finish` 或 `extractCliNextStep` / MCP 写执行器收到 `PROBE_EVIDENCE_REQUIRED`、`QUICK_ESCALATION_REQUIRED`、`QUICK_BOUNDARY_CHECK_REQUIRED`、`NO_VERIFY_COMMANDS` 或无 `testCommand` 的 `RED_RECEIPT_INVALID`
- **THEN** `PROBE_EVIDENCE_REQUIRED` 返回 `mcpActionable: false`、`mcpNoProbeExecution: true` 且 `next`/`message` 明确告知切勿重试 `specrule_finish`，须交由终端或独立盲审子代理运行 `specrule probe <id>`；其他阻断码返回精准 MCP 下一步指引且 `specrule_finish` 工具描述明示 MCP 不执行探针

#### Scenario [S2]: 非阻断常规错误不被误标为不可自愈
- **WHEN** `VERIFY_COMMAND_FAILED` 或 `SPEC_VALIDATION_FAILED` 等可在 MCP 内修复后重试的错误发生
- **THEN** 响应不得设置 `mcpActionable: false` 或 `mcpNoProbeExecution: true`，保持正常可自愈重试指引

### Requirement: 活规范索引关键词去噪与失效路径驱逐（W2-BUG-01）
`extractInvariantsAndKeywords` 与 `updateSpecIndex` 必须过滤通用英语停用词、泛化代码目录词及常见文件扩展名（同时保留 `jwt`/`tax`/`api` 等有效 3 字母领域词），并从 `keywords` 中驱逐已不存在于磁盘且已移入 `aliases` 的旧生产文件路径。

#### Scenario [S3]: 索引重命名后关键词干净且不残留停用词与已删旧路径
- **WHEN** 能力域规范标题与正文包含 `Subtotal and Tax`、`` `src/discount.mjs` ``（已重命名为 `src/promo-engine.mjs`）及 `jwt`/`api` 领域词并执行 `updateSpecIndex`
- **THEN** `spec-index.json` 的 `keywords` 不包含 `and`/`core`/`src`/`mjs` 及已删除的 `src/discount.mjs`（旧路径仅保留在 `aliases`），且保留 `jwt`/`tax`/`api`/`subtotal` 等有效域词

### Requirement: Rust 探针导入守卫、Manifest Preamble 与 macOS 大小写加固（W1 遗留 3 LOW）
`probeReferencesProdCode` 必须拦截 `::` 前后含空白或换行的嵌套伪路径（如 `fake_crate:: core_lib::check()`）同时保留根路径 `::core_lib::check()`；`hasRustPackageManifest` 必须仅在 TOML 根 preamble 或独立 `[package]` 段下识别包声明；`rust-probe` 的 `tests` 目录识别在 `win32` 与 `darwin` 均按大小写不敏感匹配。

#### Scenario [S4]: 空白嵌套 Rust 路径与 `[workspace.metadata]` 伪造包声明被拒绝而合法根路径放行
- **WHEN** 校验包含 `fake_crate:: core_lib::check()`、`fake_crate\n  ::core_lib::check()` 的探针以及在 `[workspace.metadata]` 下写有 `package.name = "decoy"` 的 `Cargo.toml`
- **THEN** 两者均被拒绝（返回 `false`），而合法根路径 `::core_lib::check()`、`foo( :: core_lib::check() )` 与顶层 preamble `package.name = "real"` 正常通过

### Requirement: 护栏全局迁移单调性与跨平台大小写作用域一致（W4-A1/A3）
`isMonotonicScopeSuperset` 在 `baselineScopes` 为空（全局规则）时，无论 `forbid` 或 `require` 只要 `candidateScopes` 也为空必须返回 `true`（禁止原样迁移全局 `require` 误报 `REQUIRE_RULE_TAMPER`）；`ruleMatchesFile` 在 `win32`/`darwin` 大小写不敏感文件系统上必须与雷达视图一致按大小写不敏感匹配作用域 glob，消除“告警放行分裂”；护栏长文本滑窗重叠须扩大至窗口一半以减少跨窗多行漏检。

#### Scenario [S1]: 全局 `require` 原样迁移放行且大小写不敏感作用域精确匹配
- **WHEN** 校验 `isMonotonicScopeSuperset([], [], 'require')`（以及缩窄为 `['src/**']` 的负向场景），并在 `win32`/`darwin` 上对 `in src/Auth/**` 匹配 `src/auth/login.ts`
- **THEN** 全局原样迁移返回 `true`、缩窄返回 `false`；大小写变体路径按 OS 规则命中拦截

### Requirement: 风险分级器原生安全信号与插值 SQL 完整接通（W4-A2）
`computeReviewPlanWithPaths` 必须调用 `hasStrictRiskSignal(addedText)` 同时覆盖 `STRICT_CONTENT_REGEX` 与 `STRICT_NATIVE_CONTENT_REGEX`（Rust `TcpListener::bind`/`ring::hmac`/`subtle::ConstantTimeEq`、Go `net.Listen`）；`SOFT_STRICT_CONTENT_REGEX` 必须覆盖 `fs`/`node:fs/promises`/`require('fs')`/Rust `std::fs`/Python `sqlite3` 等 I/O 与持久化信号防止 `PURITY_ESCAPE` 误降级；`SQL_INTERPOLATION_REGEX` 必须覆盖 Rust `format!` 与 C# `$"..."`/`$@"..."` 插值 SQL。

#### Scenario [S2]: Rust Socket、计费路径 `node:fs/promises` 与 Rust/C# 插值 SQL 全部准确升格 `strict`
- **WHEN** 非安全路径引入 `TcpListener::bind`、`src/billing/refund.ts` 引入 `node:fs/promises` 或 `sqlite3`，或源码出现 `format!("SELECT * FROM users WHERE id = {}", uid)` / `$"SELECT * FROM users WHERE id = {uid}"`
- **THEN** 评审分级全部判定为 `strict`，`hasLinearSqlRisk` 返回 `hasInterpolatedDml: true`

### Requirement: 无损活规范拆分保留 Bullet 不变量、`specrule-contracts`、围栏注释与精确正则空白（W4-A4）
`dissectLivingSpec` 与 `renderSplitLivingSpec` 必须完整保留 `## Invariants` 下的 bullet 不变量、迁移至各目标的 `<!-- specrule-contracts: ... -->` 声明、preamble 围栏代码块内部的 `# ` 注释，以及护栏指令内部的多空格/Tab 正则字面量（不得通过 `\s+` 折叠破坏 `/a  b/`）。

#### Scenario [S3]: 含 Bullet 不变量、契约注释、Preamble Bash 注释与双空格正则的活规范拆分后 100% 无损
- **WHEN** 对包含上述 4 类内容的活规范执行 `generateSpecSplitPlan` + `executeSpecSplit`
- **THEN** 拆分产物同时完整保留 `CRITICAL_BULLET_INVARIANT`、`specrule-contracts: tests/big.test.mjs`、围栏内 `# keep this bash comment` 及 `/a  b/` 精确模式

### Requirement: 只读 Store 软链/Junction 隔离、缓存内容 SHA 校验与工作区指纹联动（W4-A5）
`syncSpecStores` 必须持久化 `contentSha`，`loadCachedStoreSpecs` 必须逐段校验 `specrule/.stores/<name>` 非软链/Junction 且位于仓内、并重算缓存目录 `.md` 内容哈希校验 `contentSha`（篡改或软链逃逸一律 fail-closed 进入 `invalidStores` 并产出 `STORE_CACHE_TAMPERED` / `STORE_SYMLINK_ESCAPE` 告警）；`checkForbidGuardrails` 对只读 Store 篡改/逃逸必须产出 `FORBID_RULE_TAMPER` 阻断；`computeWorkspaceFingerprint` 必须纳入 `specrule/.stores/` 与 `specrule/stores.lock`（即使被 `.gitignore` 忽略），且 `saveDiskCache` 写失败自动清理临时文件。

#### Scenario [S4]: 篡改缓存 Store 护栏或替换为仓外 Junction 时同步触发指纹变化、拒读与 `FORBID_RULE_TAMPER`
- **WHEN** 篡改已同步 `specrule/.stores/org` 内规范正文删除 `specrule-forbid`，或将缓存目录替换为指向仓外的 Junction
- **THEN** `computeWorkspaceFingerprint` 指纹立即变化、`loadCachedStoreSpecs` 拒绝加载外部/篡改内容并告警、`checkForbidGuardrails` 报 `FORBID_RULE_TAMPER` 阻断

### Requirement: L1 Git 钩子拦截子目录 `.probes/` 且 Markdown 列表缩进护栏保活（W4-A6）
`git-guard` 预提交正则必须拦截任意子目录（如 `packages/app/.probes/`）与根目录 `.probes/`；`maskMarkdownCodeForInlineDirectives` 必须遵循 CommonMark 规则仅将空行/文件头起始的 4 空格缩进块掩码为代码块，保留紧跟列表项或段落续行的缩进 `<!-- specrule-forbid/require -->` 指令。

#### Scenario [S5]: 子目录 `.probes/` 被 L1 钩子阻断提交，列表项缩进护栏生效而空行后 4 空格伪代码块仍被隔离
- **WHEN** 暂存 `packages/app/.probes/__sr_probe_leak.test.mjs` 执行 `git commit`，并解析列表缩进护栏 vs 空行后 4 空格伪代码块护栏
- **THEN** `git commit` 被 L1 钩子以非零退出阻断；列表项内缩进护栏被准确提取，而空行后 4 空格代码块内的伪指令仍被屏蔽

### Requirement: 风险分级器安全剥离代码注释且对截断 Hunk 保持 Fail-Closed（W5-A1）
`risk-rules.ts`、`plan-engine.ts` 与 `workspace-diff.ts` 在检测 `STRICT_CONTENT_REGEX`、`STRICT_NATIVE_CONTENT_REGEX`、`SOFT_STRICT_CONTENT_REGEX`、`STANDARD_CONTENT_REGEX` 与 `detectBehaviorDomains` 时，必须先使用词法状态机剥离纯代码注释（保留所有字符串/模板字面量如 `from 'node:child_process'`、`require('fs')` 与模板插值 `${eval(...)}`）；若 diff hunk 因上下文截断出现未配对块注释（如前导 `*/` 或未闭合 `/*`）或未闭合引号/模板串，必须 fail-closed 回退未剥离原文，杜绝伪注释绕过或把注释中的 `// Never uses eval()` 误升为 `strict`。

#### Scenario [S1]: 纯注释内 `eval()`/`TcpListener::bind` 不误升 `strict`，真实导入/模板插值/截断块注释继续严拦
- **WHEN** `src/reports/export.mjs` 仅在注释中提及 `// Never uses eval()` / `/* Avoid TcpListener::bind */`，对比真实 `import('node:child_process')`、模板 `${eval("1")}` 及截断块注释 `tail */\nconst x = eval(u);`
- **THEN** 纯注释场景 `hasStrictRiskSignal` 返回 `false`；真实导入、模板插值与截断块注释全部返回 `true`

### Requirement: 规范雷达禁止软链越界读取、过滤关键字噪音并精准过滤展示护栏（W5-A2）
`matcher.ts` 在读取目标文件做符号引用扫描前必须校验每一段非软链/Junction 且真实路径位于 `projectRoot` 内；符号匹配必须采用词边界（`\b`）并跳过编程语言保留字/高频泛化词（如 `export`/`import`/`return`/`invalid`/`security` 等）与代码注释；`guardrailScopes` 匹配在 `win32`/`darwin` 均按大小写不敏感对齐；`collectActiveGuardrailSummaries` 在传入显式 `targetPaths` 时不得展示作用域与目标毫不相干的局部护栏；`formatActiveGuardrailsContextLines` 展示正则模式时必须保留原始内部多空格（如 `/a  b/`）。

#### Scenario [S2]: 软链目录零泄露、关键字 `export` 零跨域误命中、局部护栏按目标过滤且 `/a  b/` 展示不压扁
- **WHEN** 查询指向仓外 Junction 的路径、`src/discounts/calc.mjs`（对照含 `export` 关键词的 `reports-core`）及带 `in src/ledger/**` `/a  b/` 的护栏展示
- **THEN** 仓外软链返回 `null`、`export` 不再误命中 `reports-core`、`collectActiveGuardrailSummaries` 过滤无关作用域局部护栏且展示保留 `/a  b/`

### Requirement: 增量合并器无损去重围栏不变量、CommonMark 剥离列表临时契约与跨平台护栏去重（W5-A3）
`delta-merger.ts` 的 `deduplicateInvariantHeadings` 必须与 `spec-parser.ts` 对齐完整吞并 `### Invariant:` 内的围栏代码块，防止二次合并重复残留代码块正文；`buildEqualLengthCodeMask` 必须遵循 CommonMark 规则保留列表项内缩进的临时指令供 `stripTransientContractDirectivesOutsideFences` 彻底剥离；`guardrailCanonicalKey` 在 `win32`/`darwin` 必须对作用域做大小写归一化去重。

#### Scenario [S3]: 含围栏代码块不变量、列表缩进 `specrule-migrate-contract` 与大小写变体护栏合并后无重复无残留
- **WHEN** 对含围栏 `### Invariant:`、列表缩进 `specrule-migrate-contract` 与 `in src/Auth/**` / `in src/auth/**` 的增量执行 `mergeDeltaSpec`
- **THEN** 围栏不变量正文仅出现 1 次、`specrule-migrate-contract` 彻底清除、大小写等价护栏不重复追加

### Requirement: 工作树写集规范化 `..`、识别目录文件包含并安全解析多 `[files:]`（W5-A4）
`globs-slices.ts` 的 `normalizeGlob` 必须折叠 `//`、`/./`、尾斜杠与内部 `..` 路径段；`globsPotentiallyOverlap` 对无通配符路径必须检测目录包含关系（如 `src/auth` 与 `src/auth/login.ts`）；`parseTaskFileSlices` 必须屏蔽行内反引号代码中的伪 `[files:]` 并采集同一任务行内的全部 `[files: ...]` 声明。

#### Scenario [S4]: `src/x/../auth/login.ts` 与 `src/auth` 均正确检出碰撞，且任务行多 `[files:]` 忽略反引号诱饵
- **WHEN** 检验 `globsPotentiallyOverlap('src/x/../auth/login.ts', 'src/auth/login.ts')`、`globsPotentiallyOverlap('src/auth', 'src/auth/login.ts')` 与含反引号诱饵及双 `[files:]` 的任务行
- **THEN** 两组重叠均返回 `true`；任务切片忽略反引号内诱饵并完整收集全部真实声明路径

### Requirement: `doctor --fix` 拒绝语义非法配置并阻断穿写软链适配器目录（W5-A5）
`runDoctorAutoFix` 必须在写盘前同时校验 `parseError` 与 `configErrors`（任何语义错误如非法 `workflow.riskGlobs` 均 fail-closed 报错零修改），并在执行适配器修复前校验目标技能/工具目录（`.agents/skills` 及选中工具对应目录）非软链/Junction，杜绝穿写仓外。

#### Scenario [S5]: 非法 `workflow.riskGlobs` 与软链 `.agents/skills`/`.claude` 均被 `doctor --fix` 阻断且零外部写入
- **WHEN** `config.yaml` 含合法 YAML 但非法类型 `riskGlobs: "bad-scalar"`，或将工具/技能目录替换为指向仓外的 Junction 后执行 `runDoctorAutoFix`
- **THEN** 两种场景均返回明确错误且不向仓外写入任何文件

### Requirement: 探针静态审计封堵注释命令复用、空用例、未知字母数字标签与软链逃逸（W5-A6）
`assertProbeCommandNotReusingOrdinaryTestCmd` 必须在剥离 shell 注释（如 `# .probes`）后判断命令是否真实指向探针路径且非普通 `testCommand`；`staticAuditProbeFiles` 必须校验每个探针文件非软链且真实路径位于 `.probes/` 与仓内、校验每个 `test/it` 用例均含至少 1 条真实断言（禁止“1 空用例 + 1 双断言”蒙混）、拦截未知字母数字场景标签（如 `[S1a]`/`[REQ_99]`）、并在 `countEffectiveCodeLines` 正确追踪同一行内的多段块注释。

#### Scenario [S6]: `npm test # .probes`、空断言用例、`[S1a]` 伪标签及 `.probes/` 仓外 Junction 均被静态审计阻断
- **WHEN** 分别传入 `npm test # .probes`、含 0 断言用例的探针、含 `[S1a]` 未知标签的探针以及位于 `.probes/` 仓外 Junction 下的探针文件
- **THEN** 全部 4 类绕过尝试均抛出 `PROBE_INVALID` 阻断

### Requirement: 交接输出边界、托管块与更新命令安全加固
`specrule handoff` 严禁覆盖仓库内任何治理证据、活规范、变更目录、钩子或配置路径，且输出中必须剥离 ANSI 转义与控制字符；`managed-block` 必须按 CommonMark 4 列制表符展开识别缩进代码块；`specrule update` 在共享存储同步失败时严禁输出成功绿勾或同步污染索引。

#### Scenario [S1]: 交接输出拒绝覆盖受保护路径并剥离 ANSI 控制序列
- **GIVEN** 存在活跃变更及含 ANSI 转义字符的活规范不变量与 `specrule-forbid` 护栏
- **WHEN** 调用 `writeHandoffFileSafely` 尝试写入 `specrule/specs/`、`specrule/spec-index.json`、`specrule/changes/<id>/evidence.md`、`.red-receipt.json`、`.reviewed-snapshot.json`、`.claude/hooks/` 或 `.husky/`，或调用 `buildHandoffSummary` / `renderHandoffMarkdown` 生成交接摘要
- **THEN** 所有受保护路径写入均被拒绝并抛出 `INVALID_ARGUMENT`，正常仓外或普通工作路径仍可写入，且交接摘要与 Markdown 不包含任何原始 ANSI 转义或控制字符

#### Scenario [S2]: 托管块保留空格加制表符缩进代码块且 update 在存储失败时诚实报错
- **GIVEN** Markdown 文档包含 ` \t<!-- SPECRULE:START -->` 构成的 4 列缩进代码块，以及配置了不可达共享存储的 `specrule/config.yaml`
- **WHEN** 执行 `applyCustomManagedBlock` 与 `runUpdateCommand`
- **THEN** 空格加制表符缩进代码块内的示例标记被完整保留不被篡改，且 `runUpdateCommand` 在 `storeRes.ok === false` 时返回退出码 `1`、不打印成功绿勾 `✔` 且不向索引写入半残外部存储

### Requirement: 复审快照防软链隐身与跨行高危注入阻断
`collectWorkspaceSnapshot` 与 `refreshReviewAfterImportantFix` 必须纳入目录树与工作区符号链接/联接指纹，并在审查后增量修复中同时识别新增行与跨行拼接后新引入的高危安全信号。

#### Scenario [S3]: 审查后新增软链/联接或跨行拆分 SQL 注入均阻断 --refresh-review
- **GIVEN** 一个已通过 `standard` 级审查的普通变更，且生产代码原有未插值的多行 `SELECT * FROM users` 字面量
- **WHEN** 审查后在 `specrule/specs/` 或 `src/` 下引入目录联接/符号链接，或仅修改后续一行拼接 `+ " WHERE id=" + id;` 构成跨行 SQL 注入后执行 `refreshReviewAfterImportantFix`
- **THEN** 两种攻击路径均抛出 `REVIEW_REFRESH_DENIED` 阻断快捷刷新，而审查后不含高危信号且无软链变更的小幅安全修复仍可正常放行

### Requirement: 工作树联接逃逸与分离头数据保护
`createChangeWorktree` 必须拒绝向符号链接/目录联接指向的 `<repo>-worktrees` 创建工作树；`mergeChangeWorktree` 必须在关联工作树处于分离头（detached HEAD）或偏离记录分支时 fail-closed 拒绝合并清理，避免静默销毁未合并提交。

#### Scenario [S4]: 阻断工作树根联接逃逸并保护分离头未合并提交不被 --clean 销毁
- **GIVEN** `<repo>-worktrees` 被预置为指向仓外目录的目录联接，或另一关联工作树被切换至 detached HEAD 并新增未合并提交
- **WHEN** 分别调用 `createChangeWorktree` 与 `mergeChangeWorktree(..., { clean: true })`
- **THEN** 两者均抛出 `WORKTREE_ERROR` 阻断执行，仓外目录零写入，分离头关联工作树及其提交被完整保留，正常位于声明分支的提交仍可正常合并清理

### Requirement: 校验器证据精确匹配与基线重锚凭证联动失效
`verifier` 在复用新鲜验证证据时必须基于 CommonMark 代码块遮罩并精确校验 `(exit 0, <ms>ms)` 格式，且直接执行优化必须校验目标为普通文件；`reanchorChangeBaseline` 改写基线锚点时必须同步清除陈旧的验证指纹、审查与探针凭证。

#### Scenario [S5]: 校验器拒绝伪造 exit 0999 证据复用并禁止将目录当作直连可执行文件
- **GIVEN** `evidence.md` 中存在伪造的 `(exit 0999, 10ms)` 通过行，或将绝对目录路径传入 `verifyChange` 的 `testCommand`
- **WHEN** 分别以 `reuseFreshVerification: true` 和目录 `testCommand` 调用 `verifyChange`
- **THEN** 伪造的 `exit 0999` 证据被拒绝复用（触发真实重跑），目录路径不再误走 `shell: false` 触发 `spawn ... ENOENT/EACCES`，真实合法 `(exit 0, <ms>ms)` 证据仍可正常复用

#### Scenario [S6]: 基线重锚同步作废陈旧验证指纹、审查记录与复审快照
- **GIVEN** 一个已记录 `verifiedFingerprint`、`review` 批准与 `.reviewed-snapshot.json` 的变更在提交新代码后执行基线重锚
- **WHEN** 调用 `reanchorChangeBaseline(repo, changeId, 'HEAD')`
- **THEN** `.specrule.yaml` 中的 `baseSha`/`baseTree` 与本地锚点 ref 更新至目标提交，同时 `verifiedFingerprint`、`verifiedAt`、`verifiedArtifactsFingerprint`、`verifiedCommandsDigest`、`review`、`probe` 及 `.reviewed-snapshot.json` 全部被同步清除

### Invariant: 跨进程文件锁严禁在超时或错误时降级为无锁写或误删他人锁；受控契约迁移严禁向纯 `ADDED` 变更开口子，且基线取值必须严格来自 `spec-index.json`；`specrule-forbid` 护栏对未声明该指令的仓库必须 100% 零影响、零误报，对只读 Store 与基线规则必须防篡改 fail-closed。

### Invariant: 确定性安全护栏向后兼容不变量

### Invariant: 确定性安全护栏与向后兼容不变量

### Invariant:
- 全仓 `src/` 运行时循环依赖数与大小写敏感相对导入错误数 MUST 永久为 `0`（由 `npm run lint:cycles` 在 CI 与 Release 中零依赖强制阻断），且 `.github/workflows/release.yml` 防争抢改造 MUST NOT 删减任何三平台（Ubuntu/macOS/Windows）验收门禁。

### Invariant:
- `release.yml` 必须在 npm 未配置凭据时优雅跳过 npm 发布而不阻断 GitHub Release，且绝不允许将 `tests/`、`specrule/` 或 `.git/` 打包进 npm tarball；未通过真机 Level-2 实测的 GUI 适配器绝不升格为 `verified`。

### Invariant: 零原生依赖、零循环依赖与确定性安全守恒

### Invariant: 绝不因弹性机制放行任何真实 macOS 失败或中途超时

### Invariant: No Real macOS Test Failure May Ever Bypass Publish Gate

### Invariant: No baseline guardrail migration or malformed `workflow.riskGlobs` configuration may ever silently weaken enforcement or downgrade a `strict` risk boundary to `light`, and no `--plan` path may escape the repository root.

### Invariant: Splitting slow soak tests into `test:heavy` MUST NEVER drop any test file from CI/Release execution or shrink any bound `contractTests` baseline, and `readStdinBounded` MUST NEVER busy-spin indefinitely on `EAGAIN`.

### Invariant: Unwrapping `npm test` or memoizing fingerprint directory prefixes MUST NEVER relax symlink/boundary containment or allow shell execution, and bare source files MUST NEVER be recorded as `weak` RED receipts even when `--trust` is passed.

### Invariant: `specrule mcp` 绝不暴露 `specrule_probe` 工具或绕过参数；关键词去噪不得误杀有效领域词或改变 `aliases` 既有重命名追溯语义。

### Invariant: 只读 Store 缓存严禁跟进软链/Junction 或静默接受篡改内容；无损拆分严禁静默丢弃任何不变量、契约注释或围栏代码块正文。

### Invariant: 去注释风险分级遇截断块注释/未闭合字符串必须 fail-closed 保留原文；雷达、合并器、工作树与探针审计严禁跟进仓外软链或静默放行空断言/语义非法配置。

### Invariant: 治理证据保护、复审防绕过与工作树安全不变量
- 任何 `handoff --out` / `--temp` 写入严禁覆盖 `specrule/specs/`、`specrule/changes/`、`specrule/spec-index.json` 或钩子目录，且不得将未清洗的 ANSI 控制序列注入交接上下文。
- 复审快照与 `--refresh-review` 严禁静默忽略符号链接/目录联接或放行跨行拆分引入的高危安全信号；工作树清理严禁静默销毁分离头未合并提交；基线重锚严禁保留旧基线上的验证与审查凭证。
