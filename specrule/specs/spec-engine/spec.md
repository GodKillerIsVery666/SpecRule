# Specification: spec-engine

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

### Requirement: Full-Gate Zero-Side-Effect Post-Review Refresh
`verify --refresh-review` 与 `refreshReviewAfterImportantFix` SHALL 将审查快照升级为 `version: 2`（绑定 8 语言 `countTestCases`、`artifactsFingerprint`、`livingSpecsHash` 及 `redReceipt` 哈希），拒绝旧版 `version < 2` 快照，在一次原子落盘前强制校验规格/活规范未篡改、场景 100% 追溯、RED 回执未删除且守恒有效，并在任一门禁拒绝时保证 `.specrule.yaml`、`.reviewed-snapshot.json` 与 `spec-index.json` 逐字节不变。

#### Scenario [S1]: 拒绝审后篡改规格/活规范、新增未映射场景及删除非 JS 测试或 RED 回执，且允许合法 tasks.md 勾选与有界热修
- **GIVEN** 一个已通过 `standard` 审查并记录 `version: 2` 快照的 Python 变更
- **WHEN** 审后分别尝试 ① 修改 delta `spec.md` 削弱 `Invariant`、② 修改 `specrule/specs/` 活规范、③ 新增未映射 `[S9]`、④ 删除 Python 测试函数 `def test_*`、⑤ 删除 `.red-receipt.json`、⑥ 对旧 `version: 1` 快照调用 `--refresh-review`；以及 ⑦ 仅勾选 `tasks.md` 并做 <=40 行合法热修
- **THEN** 攻击 ①–⑥ 全部被拒绝（`REVIEW_REFRESH_DENIED`）且 `.specrule.yaml`、`.reviewed-snapshot.json` 与 `spec-index.json` 逐字节保持不变；合法场景 ⑦ 成功刷新并二次刷新被拒绝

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

### Requirement: Zero-Follow Workspace & Production Fingerprinting
`computeWorkspaceFingerprint()`、`computeArtifactsFingerprint()` 与 `computeProductionTokenFingerprint()` MUST 全链路使用 `lstatSync` 禁止跟随指向仓外或循环的符号链接/Junction。

#### Scenario [S6]: 修改仓外符号链接/Junction 目标不改变工作区与生产指纹
- **GIVEN** 仓库内存在指向仓外目录的 `src/ext-link` Junction/符号链接（以及自引用循环软链）
- **WHEN** 两次调用 `computeWorkspaceFingerprint()` 与 `computeProductionTokenFingerprint()` 并在其间修改仓外文件内容
- **THEN** 不抛异常、不陷入死循环，且前后指纹完全一致（外部编辑零影响）。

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

### Requirement: 审前 RED 豁免与审后受限刷新无死锁协作
`ReviewedWorkspaceSnapshot` v2 MUST 在审查快照中记录 `allowNoRedReasonAtReview` 与各测试文件的 skip/only/xfail 跳过标记基线（旧快照缺失字段按 fail-closed 未豁免处理）。当变更在**审前**已通过有效 `--allow-no-red` 豁免过审、审后未删改 `.red-receipt.json` 且豁免理由未变、同时满足全部 6 重受限刷新门禁（含测试文件/用例/断言零缩水与零新增 skip/only/xfail 标记）时，`specrule verify <id> --refresh-review` MUST 成功刷新审查并写入审计记录；若审前未豁免、审后新增或篡改豁免理由、组合 `--refresh-review --allow-no-red`、或在审后新增 skip/only/xfail 标记，MUST 以 `REVIEW_REFRESH_DENIED` 拒绝。

#### Scenario: [S4] 审前豁免受限刷新解死锁与审后逃逸阻断
- **WHEN** `standard` 变更在 `review` 前已记录 `.red-receipt.json` 并通过 `--allow-no-red "<reason>"` 完成验证与过审，审后仅做有界修复（≤2 文件、≤40 行、零删断言、零新增 skip）并执行 `specrule verify <id> --refresh-review`
- **THEN** 刷新 MUST 成功（`refreshCount === 1`）并追加审计记录；若审前未豁免却在审后改坏 RED 块、或审后篡改 `allowNoRedReason`、或审后在测试文件中新增 `it.skip`/`@unittest.skip`/`@pytest.mark.xfail`、或传 `--refresh-review --allow-no-red`，MUST 以 `REVIEW_REFRESH_DENIED` 拒绝

### Requirement: 核心引擎模块化拆解与薄 Facade 兼容导出
五大核心模块（`red-receipt`、`probe-runner`、`worktree-manager`、`change-manager`、`traceability`）MUST 拆分为单一职责子目录模块，且原 `src/core/<module>.ts` 入口 MUST 作为薄 Facade 完整重导出全部既有公开 API（零破坏既有调用方与契约测试）；同时 MUST 提供纯 TypeScript 表驱动 8 语言 `LanguageDriver` 注册表（覆盖 `js`、`python`、`go`、`rust`、`java`、`csharp`、`cpp`、`kotlin`），严禁引入任何原生二进制或 WASM 运行时依赖。

#### Scenario: [S1] 薄 Facade 公开 API 全量兼容与表驱动 LanguageDriver 注册
- **WHEN** 外部调用方从 `src/core/{red-receipt,probe-runner,worktree-manager,change-manager,traceability}.ts` 导入全部既有公开函数/常量，并查询 `LANGUAGE_DRIVERS` 注册表（按语言 ID 或文件扩展名检索 8 种语言）
- **THEN** 所有既有导出符号 MUST 保持类型与运行时行为完全一致，且 `LANGUAGE_DRIVERS` MUST 返回 8 种受支持语言的完整驱动定义（含扩展名、注释风格、命令特化契约），不依赖任何原生/WASM 模块

### Requirement: Lossless Living-Spec Split Planning and Mechanically Verified Splitting under `specrule sync`
`specrule sync` MUST support read-only `--split-plan <cap> [--max-lines <n>] [--json]` and atomic lossless `--split <cap> --plan <file> [--dry-run] [--allow-oversize] [--json]` without adding any new top-level CLI subcommand (`<= 25`), enforcing 100% conservation of Requirements, Scenarios, full multi-line Invariant blocks, `specrule-forbid`/`specrule-require` guardrails, and bound `contractTests` baselines.

#### Scenario [S1]: Deterministic split planning, lossless split execution, dry-run purity, and 25-command cap
- **WHEN** `specrule sync --split-plan <cap> --json` and `specrule sync --split <cap> --plan <file>` are executed on a bloated living spec
- **THEN** `--split-plan` writes zero files and outputs a deterministic `planVersion: 1` plan with `sourceDigest`
- **AND** `--dry-run` validates all conservation rules with zero disk writes, while real `--split` atomically updates `specrule/specs/*/spec.md` and `specrule/spec-index.json`, conserving 100% of requirements, scenarios, multi-line invariants, guardrails, and `contractTests` baselines (`Math.max(old, cur)`, `counterVersion: 2`) so `specrule doctor` reports zero `SPEC_BLOAT` advisories.

#### Scenario [S2]: Fail-closed conservation, drift, active-change, symlink, mode-conflict, and bloat guards
- **WHEN** `specrule sync` receives conflicting mode flags (`SYNC_MODE_CONFLICT`), a drifted `sourceDigest` (`SPLIT_SOURCE_DRIFT`), an active unarchived change targeting `<cap>` (`SPLIT_ACTIVE_CHANGE_CONFLICT`), an empty remaining source (`SPLIT_EMPTY_SOURCE`), an undeclared existing target (`TARGET_ALREADY_EXISTS`), any dropped/duplicated requirement, dropped multi-line bare invariant, dropped guardrail, dropped contract test, oversized post-split target (`POST_SPLIT_BLOAT` without `--allow-oversize`), or symlink/out-of-repo `--plan` or target paths
- **THEN** the command aborts with a non-zero exit code and deterministic machine error code while leaving `specrule/specs/` and `specrule/spec-index.json` byte-for-byte untouched.

#### Scenario [S5]: Explicit `append: true` target merge conservation and atomic rollback on write fault
- **WHEN** a split plan targets an existing capability with `append: true`
- **THEN** pre-existing target requirements, invariants, guardrails, and `contractTests` are conserved alongside migrated entries (rejecting duplicate requirement collisions), and any injected write failure restores every pre-existing spec and `spec-index.json` without leaving orphan directories.

### Requirement: 增量规范归档护栏保活、零污染临时备份与索引防膨胀卫生
`mergeDeltaSpec` MUST 复用 `spec-guardrails-parser.ts` 在围栏代码块外提取并校验 Delta Spec 中的 `specrule-forbid` / `specrule-require` 与 `specrule-contracts` 指令，以规范键并集幂等合并至活规范（绝不静默丢弃既有或新增护栏，非法正则/作用域 fail-closed 报错，严禁将 `migrate/retire-contract` 写入活规范）；`archive-sync.ts` 的磁盘回滚备份 MUST 写入 `os.tmpdir()/specrule-backups/<repoHash>/`（`mkdtempSync` + `0o700`）并在写入成功后清理，同时 `git-guard.ts` MUST 阻断暂存 `specrule/.backup/`；`extractInvariantsAndKeywords` MUST 过滤纯数字与 ≥16 位 hex 关键词并封顶 ≤48，在存在显式 `### Invariant:` 时停止把普通 `### Requirement:` 摘要混入 `invariants[]`。

#### Scenario [C1]: Delta Spec 护栏指令归档幂等保活且非法护栏/围栏伪指令/迁移指令严格受控
- **GIVEN** Delta Spec 包含有效 `specrule-forbid`、`specrule-require`、`specrule-contracts`、围栏内假护栏、一次性 `specrule-retire-contract`，以及含非法作用域/ReDoS 的异常护栏用例
- **WHEN** 调用 `mergeDeltaSpec`（含首次创建、二次幂等重跑与合并进既有带旧护栏的活规范）
- **THEN** 既有与新增合法护栏与契约声明全部保活且无重复，围栏内假指令与 `retire-contract` 绝不写入活规范；非法护栏在落盘前 fail-closed 返回合并错误

#### Scenario [C2]: 归档/同步回滚备份移出仓库零污染且 L1 git-guard 阻断 `specrule/.backup/`
- **GIVEN** 存在既有活规范的 Git 仓库执行归档合并，并安装 `specrule git-guard`
- **WHEN** 更新已有活规范完成归档，随后人工创建并暂存 `specrule/.backup/old/spec.md` 尝试提交
- **THEN** 归档完成后仓库内不生成 `specrule/.backup/` 且临时目录中本次备份已清理；`git-guard` 钩子拒绝提交 `specrule/.backup/` 路径

#### Scenario [C3]: 活规范索引过滤纯数字与长 hex 噪音并保持显式不变量纯净
- **GIVEN** 活规范含显式 `### Invariant:`、多条 `### Requirement:`、大量反引号数字常量（`000`/`300`/`1_300_000`）与 64 位 SHA-256 hex 向量，以及仅含 Requirement 的旧版无不变量规范
- **WHEN** 调用 `extractInvariantsAndKeywords`
- **THEN** 显式不变量规范的 `invariants` 仅保留显式不变量不混入 Requirement 正文，`keywords` 过滤纯数字与 `>=16` 位 hex 且数量 `<=48`；无显式不变量的旧规范仍保留 Requirement 摘要兼容回退

### Requirement: 零依赖跨宿主 MCP Server（`specrule mcp`）与 `stdout` 双重硬隔离
系统 MUST 提供纯 Node 零新增依赖的 `specrule mcp [--root <dir>] [--read-only] [--print-config [tool]]` 子命令，以及 `specrule new --json` 结构化输出；MCP stdio 通道 `stdout` MUST 仅输出合法 JSON-RPC 2.0 帧，支持 NDJSON（`\n`/`\r\n`）与 `Content-Length` 双分帧、单帧体量上限防 OOM、legacy `initialize` 与 `2026-07-28` 无状态直调双协议兼容，并将协议错误与工具业务错误严格分离。

#### Scenario [S1]: 双分帧、双代协议握手、UTF-8 拼包、超大帧防护与 `stdout` 零污染
- **WHEN** 通过真实子进程启动 `node bin/specrule.js mcp --root <repo>` 并分别发送 NDJSON（含 `\r\n`、多字节中文 UTF-8 分片）与 `Content-Length` 帧，执行 `initialize` / `notifications/initialized` / `ping` / `tools/list` / 无握手直调 / 畸形 JSON / 未知方法 / 超出 `SPECRULE_MCP_MAX_FRAME` 的超大帧
- **THEN** `stdout` 每一帧均按对应分帧协议输出合法 JSON-RPC 2.0（诊断日志仅走 `stderr`），畸形 JSON 返回 `-32700` 后进程存活，未知方法返回 `-32601`，超大帧返回 `-32600` 无 OOM，未知通知静默无回包

#### Scenario [S2]: 最小 8 工具集、5 个只读工具执行与 `--read-only` 双端裁剪
- **WHEN** 在标准模式与 `--read-only` 模式下调用 `tools/list` 及 5 个只读工具（`specrule_context`、`specrule_status`、`specrule_handoff`、`specrule_doctor`、`specrule_validate`）
- **THEN** 标准模式暴露 8 个工具、`--read-only` 模式仅暴露 5 个只读工具并拒绝写工具调用；只读工具在已初始化仓库返回结构化 JSON，在未初始化仓库返回 `isError: true` 与稳定错误码且绝不泄漏堆栈或仓外绝对路径

#### Scenario [S3]: `new --json` 与受治理写/门禁工具通过隔离子进程 100% 复用 CLI 门禁
- **WHEN** 通过 MCP 调用 `specrule_new`、`specrule_verify`（含 `red: true`）与 `specrule_finish`（即使父环境注入 `SPECRULE_HUMAN_APPROVAL=1`）
- **THEN** `new --json` 输出合法 JSON；写/门禁工具经异步 `execFile` 调用本机 CLI 且剥离危险环境变量，未录 RED/未过验证的 `specrule_finish` 必以 `isError: true` 及稳定 SpecRule 错误码拦截，绝不绕过任何既有门禁

### Requirement: MCP 特权禁参红线、`cwd` 沙箱锚定、写队列串行化与只读配置生成
MCP 工具层 MUST 对特权豁免参数实行 schema 与运行时双重硬拦截、将 `cwd` 严格锚定在 `projectRoot` 或实时已登记的同仓 sibling worktree 内、对写工具实行进程内 FIFO 串行排队并支持取消中断，且 `--print-config` MUST 保持纯只读零落盘。

#### Scenario [S4]: 特权豁免与命令注入参数双重硬拦截（零副作用）
- **WHEN** `tools/call` 传入任何禁参字段（`trust`、`allowNoRed`、`overrideTier`、`adjudicateProbe`、`allowDegraded`、`deferApproved`、`force`、`fix`、`test`、`lint`、`build`、`cmd`、`out`、`extraArgs` 或未知字段）或在标量字段中注入 `--trust`/`--force` 等标志
- **THEN** 请求在派发子进程前被拦截并返回 `-32602`（含 `E_FLAG_FORBIDDEN`），工作区零文件变更

#### Scenario [S5]: `cwd` 路径穿越与符号链接逃逸全拦截，同时放行合法子目录与已登记 sibling worktree
- **WHEN** 调用 MCP 工具并传入 `cwd` 指向 `../`、仓外绝对路径或指向仓外的符号链接/联结，对比合法相对子目录与 `git worktree list` 实时已登记的同仓 sibling worktree
- **THEN** 所有越界与符号链接逃逸均被拒绝（`E_CWD_ESCALATE`），合法子目录与已登记 sibling worktree 正常放行

#### Scenario [S6]: 并发写工具 FIFO 串行排队与 `notifications/cancelled` 取消支持
- **WHEN** 在同一 MCP 会话中并发发送两条 `specrule_new` 写请求，以及对在途请求发送 `notifications/cancelled`
- **THEN** 两条并发写请求经进程内 FIFO 队列有序完成且不破坏目录状态，取消通知不造成挂死或损坏后续帧

#### Scenario [S7]: `specrule mcp --print-config` 覆盖多宿主只读配置生成且零落盘
- **WHEN** 在已初始化仓库针对 `cursor`/`claude`/`codex`/`trae`/`windsurf`/`copilot`/`qoder`/`generic` 运行 `specrule mcp --print-config <tool>`，以及在未初始化仓库运行
- **THEN** 已初始化仓库按宿主格式（JSON/TOML/CLI 命令）输出含绝对路径、`--root` 与 `--read-only` 提示的只读片段且零文件写入；未初始化仓库返回非零退出码

### Requirement: MCP Structured Gate Error Code & Concise Message Unwrapping
`specrule finish --json` 在 STRICT 探针阻断时 MUST 输出顶层 `code: "PROBE_EVIDENCE_REQUIRED"`，且 `McpToolExecutor` MUST 优先透传子进程顶层 `code`（如 `QUICK_BOUNDARY_CHECK_REQUIRED`、`QUICK_ESCALATION_REQUIRED`、`PROBE_EVIDENCE_REQUIRED`）与简洁可读的 `reasons`/`next` 摘要，MUST NOT 退化为 `E_CHILD_FAILED` 或把截断的原始 JSON 塞进 `message`。

#### Scenario [S1]: MCP 精准透传顶层门禁错误码与简洁摘要
- **WHEN** `specrule_finish` 触发 `QUICK_BOUNDARY_CHECK_REQUIRED`、`QUICK_ESCALATION_REQUIRED` 或 `PROBE_EVIDENCE_REQUIRED`（含前置 `MISSING_SCENARIO` 告警）
- **THEN** MCP `structuredContent.code` 精确等于对应门禁码且 `message` 为简洁人类可读摘要（不以原始 `{` JSON 块开头）

### Requirement: Compiled Bytecode Exclusion in Production File Classification
`isProductionSourcePath` MUST 过滤 `__pycache__/`、`.pytest_cache/` 以及 `.pyc`/`.pyo`/`.class`/`.o`/`.pdb` 等编译字节码产物，防止运行时生成的临时字节码污染 `changedProdFiles` 与风险档判定。

#### Scenario [S2]: Python 与 Java 字节码产物被排除出生产变更清单
- **WHEN** 仓库产生 `src/__pycache__/calc.cpython-314.pyc`、`out/Main.class` 与真实 `src/calc.py`
- **THEN** `isProductionSourcePath` 对字节码返回 `false`，对真实源码 `src/calc.py` 仍返回 `true`

### Requirement: Python Leading Indented Body Comment Scenario Traceability
`scanScenarioTraceability` MUST 识别 Python `def test_*:` 函数体内首条可执行语句前的缩进 `# [Sn]` / `@spec Sn` 注释，同时严禁误捕获函数体深处或后续相邻函数的注释。

#### Scenario [S3]: Python 方法体首部缩进注释追溯且不越界污染
- **WHEN** Python `def test_s1_case(self):` 首行缩进写 `# [S1]`（在首条可执行语句前）
- **THEN** `[S1]` 正确映射；写在函数体可执行语句之后或已跳出缩进的注释不被误关联到前一个函数

### Requirement: Inline & Post-Block `assert` Counting
`countAssertionsInTestContent` MUST 识别 Java/Python 单行 `{ assert ...; }`、分号后 `; assert ...` 与块后 `} assert ...` 断言语句，同时严禁误匹配普通标识符或注释/字符串中的 `assert`。

#### Scenario [S4]: Java 单行方法与 post-catch `assert` 准确计数且拒绝伪匹配
- **WHEN** Java 测试方法写 `static void test_s1() { assert ok; }` 或 `try { ... } catch (Exception e) { th = true; } assert th;`
- **THEN** `countAssertionsInTestContent` 准确计为 2；注释 `// assert x`、字符串 `"assert x"` 与变量名 `my_assert = 1` 计为 0

### Requirement: Guardrail-Scope Aware Living-Spec Radar
`querySpecContext`、`collectActiveGuardrailSummaries` 与 `renderTopInvariantsBanner` MUST 在仅凭正文反引号路径未命中的情况下，依据有效编译的 `specrule-forbid`/`specrule-require` 作用域 glob 及全局生产文件禁止规则提前推送命中规范与活跃护栏告警，同时保持对非生产路径与无关能力的零噪音隔离。

#### Scenario [S1]: Scoped guardrail in read-only org store surfaces proactively in context and banner
- **GIVEN** 只读外部共享库 `specrule/.stores/org/org-security/spec.md` 声明了 `<!-- specrule-forbid: /\beval\s*\(/ in packages/** | Org policy forbids eval() -->` 且正文未反引号列出 `packages/alpha/src/index.mjs`
- **WHEN** 对 `packages/alpha/src/index.mjs` 调用 `querySpecContext` 或 `renderTopInvariantsBanner`
- **THEN** 返回命中的 `store:org/org-security`（原因 `guardrail scope (packages/**)`）、其不变量与活跃护栏告警，且 `findUncoveredSpecWarnings` 仍忽略只读 Store

#### Scenario [S2]: Global forbid surfaces on production targets while isolating non-production and unmatched paths
- **GIVEN** 活规范或只读库存在全局无 `in <glob>` 的 `specrule-forbid` 规则以及限定在 `packages/**` 的作用域规则
- **WHEN** 分别查询生产路径 `apps/web/main.ts`、非生产路径 `README.md` 以及显式空集合且无目标路径的 `collectActiveGuardrailSummaries(root, new Set())`
- **THEN** `apps/web/main.ts` 仅收到全局 `forbid` 告警且不污染 `matchedSpecs`；`README.md` 与无目标路径的空集合调用均返回 0 条无关护栏

### Requirement: Actionable MCP Gate Diagnostics and Clean Print-Config
`McpToolExecutor` 与 `close-phase.ts` MUST 将 Gate B 校验失败、测试命令失败/超时、零命令配置以及 `QUICK_ESCALATION_REQUIRED` 转换为精确结构化错误码、包含关键失败摘要的 `message` 与顶层 `next` 指引，且 Windows 下 `specrule mcp --print-config claude` MUST 输出无双反斜杠 `\\` 的跨 Shell 洁净路径。

#### Scenario [S3]: MCP surfaces VERIFY_COMMAND_FAILED with sanitized outputTail and top-level next
- **GIVEN** 变更测试失败且测试输出包含形如 `ERR_USER_NOT_FOUND` 的业务断言错误
- **WHEN** 通过 MCP 调用 `specrule_verify` 或 `specrule_finish`
- **THEN** 返回 `code: "VERIFY_COMMAND_FAILED"`（绝不误抓测试输出中的 `USER_NOT_FOUND` 或退化为 `E_CHILD_FAILED`）、`message` 含命令标签/退出码与失败尾段，且顶层 `next` 非空可执行

#### Scenario [S4]: MCP surfaces SPEC_VALIDATION_FAILED and QUICK_ESCALATION_REQUIRED with top-level next
- **GIVEN** 变更规格存在校验错误，或 `quick` 变更触发高危路径升级（`exitCode: 4`）
- **WHEN** 通过 MCP 调用 `specrule_verify` 或 `specrule_finish`
- **THEN** 分别返回 `code: "SPEC_VALIDATION_FAILED"`（含错误条目摘要）与 `code: "QUICK_ESCALATION_REQUIRED"`（含升级原因与创建文件），且顶层 `next` 与 `PROBE_EVIDENCE_REQUIRED` 均直接暴露可执行下一步

#### Scenario [S5]: Print-config claude normalizes Windows backslashes while preserving shell quoting safety
- **GIVEN** 在 `renderHostConfigSnippet('claude', ...)` 传入含空格与中文的 Windows 风格路径及带 `$`/引号的路径
- **WHEN** 生成 `claude mcp add` 命令片段
- **THEN** Windows 路径片段转换为 `/`（无 `\\` 双反斜杠），且 `$`、反引号与双引号仍被安全转义

### Requirement: Symlink-Safe Effective Living-Spec Index Loading
`buildEffectiveEntries` MUST 仅以经 `readSafeLivingSpecMarkdown` 与非软链目录校验通过的活规范为基础合并 `spec-index.json` 历史索引，立即驱逐后续被替换为软链/目录联接、隐藏目录或非法路径键的缓存条目。

#### Scenario [S1]: Evict previously indexed living spec replaced by symlink or junction
- **GIVEN** 能力域 `sec-cap` 已通过正常流程写入 `specrule/spec-index.json`（含 `guardrailScopes` 与 `invariants`），随后 `specrule/specs/sec-cap` 被替换为指向仓外目录的目录联接/软链，或 `spec-index.json` 中混入 `.hidden` / `../escape` 非法键
- **WHEN** 调用 `buildEffectiveEntries` 或 `querySpecContext`
- **THEN** 仅返回合法非软链活规范，`sec-cap` 及其旧 `guardrailScopes`/不变量与非法键全部被驱逐（0 泄漏），合法同级活规范保持完整

### Requirement: Complete Bearer Padding Redaction and Command Label Scrubbing
`SECRET_TOKEN_RE` MUST 完整脱敏带尾部 `=`/`==` Base64 填充的 `Bearer` 令牌，且 `extractCliErrorMessage` MUST 对 `failedCmd.label` 执行脱敏清洗与长度封顶。

#### Scenario [S2]: Redact Bearer Base64 padding and scrub malicious failedCmd.label
- **GIVEN** 测试失败输出包含 `Bearer dG9rZW4xMjM0NTY3OA==`、`Bearer abcdefghijkl=` 等带填充令牌，且 `failedCmd.label` 含 ANSI 转义、宿主机路径、Bearer 令牌与超长换行内容
- **WHEN** 调用 `scrubCommandOutputForMcp`、`sanitizeErrorText` 或 `extractCliErrorMessage`
- **THEN** 所有 `Bearer` 令牌及尾部 `=`/`==` 被整体替换为 `<redacted>`（无残留 `=`），且输出中的 `label` 不含 ANSI/控制符、宿主机路径、凭据或换行且长度 `<= 64` 码点

### Requirement: JS/TS 正则字面量断言扫描零吞没
`stripStringsForAssertionScan` 与 `countAssertionsInTestContent` / `extractAssertionTokens` 在处理 JS/TS 测试文件时 MUST 正确识别并跳过正则字面量（`/pattern/flags`，含字符类 `[...]` 与转义），避免正则内的奇数个反引号/单双引号打开未闭合字符串而吞没后续全部 `expect(` 断言，同时不得将正则内部的 `/expect\(/` 误计为真实断言。

#### Scenario [S1]: 正则字面量含奇数反引号/引号不吞没后续断言且不误计正则内伪断言
- **GIVEN** 一份 JS/TS 测试源码在首个用例中包含 `expect(md).toMatch(/``[^`]*`[^`]*``/)`、`expect(s).toMatch(/['"`]/)` 与 `const re = /expect\(1\)/`
- **WHEN** 调用 `countAssertionsInTestContent` 与 `extractAssertionTokens`
- **THEN** 后续全部真实 `expect(...)` 断言均被完整计数与提取（零吞没），且 `/expect\(1\)/` 不被误计为断言；除法表达式 `a / b` 仍正常扫描

### Requirement: 多语言仓盲探针按栈匹配运行器，杜绝异构 probeCommand 劫持死锁
在同时包含编译型语言（如 Rust/Java/C#/Go/C++）与脚本语言（JS/TS 或 Python）的多语言仓中，当 `specrule/config.yaml` 配置了编译型 `verification.probeCommand`（例如 `cargo test -p limiter-core`）时，JS/TS 与 Python 盲探针 MUST 忽略异构栈的 `probeCommand` 并自动走原生确定性运行器（Vitest / `node --test` / `pytest` / `unittest`），绝不得用 `cargo test` 劫持 `.test.ts` 探针或陷入非交互 `--trust` 死锁。

#### Scenario [S2]: 多语言 Rust+TS 仓执行 TS 盲探针忽略未授权的 cargo probeCommand
- **GIVEN** 仓库配置了 `verification.probeCommand: "cargo test -p limiter-core --no-fail-fast"` 且未信任该命令
- **WHEN** 针对 `.probes/__sr_probe_adversarial.test.ts` 或 `.probes/__sr_probe_adversarial.py` 调用 `detectProbeRunnerCommand`
- **THEN** 自动忽略异构 `cargo test` 并返回 JS/TS（Vitest / `node --test`）或 Python（`pytest` / `unittest`）原生运行计划，而不抛 `VERIFY_COMMANDS_UNTRUSTED`；而若配置了同栈 `npx vitest run ...` 且未信任则仍正常 fail-closed 拦截

### Requirement: 活规范基线护栏批量读取零 O(N) 子进程风暴
`checkForbidGuardrails` 读取 Git 基线提交中的活规范时 MUST 使用单次 `git cat-file --batch` 批量拉取全部 `specrule/specs/*/spec.md` 对象（按 UTF-8 字节长度精确解析，零中文/多字节偏移错位），在多域大仓下消除 `O(N)` 循环 `git show` 性能瓶颈，且 100% 保持既有 `GUARDRAIL_VIOLATION` 与 `FORBID_RULE_TAMPER` 语义。

#### Scenario [S3]: 多域含中文活规范通过单次批量拉取保持完整防篡改与违例检测
- **GIVEN** 仓库包含 10 个以上含中文字符与 `specrule-forbid` 护栏的活规范（其中部分在工作区被删除或违例触发）
- **WHEN** 调用 `checkForbidGuardrails`
- **THEN** 准确检出中文活规范上的 `FORBID_RULE_TAMPER` 与生产代码违例 `GUARDRAIL_VIOLATION`，无乱码截断，且干净代码零误报

### Requirement: SessionStart 钩子优先注入活跃变更关联域与共享目录雷达降噪
`hooks/session-start.mjs` 在超过 4 个活规范的大仓中 MUST 优先注入当前活跃变更关联能力域的不变量，确保大仓不再遗漏正在修改的域；`spec-index` 在查询已被某活规范 `exact path` 或 `renamed alias` 精确声明的具体文件时 MUST 抑制其他无关兄弟域通过共享父目录 `dirPrefixes` 产生的误命中噪音（仍保留未归属新文件兜底、目录查询、符号引用与护栏作用域匹配）。

#### Scenario [S4]: 大仓 SessionStart 卡片优先展示第 10+ 号活跃变更所属能力域不变量
- **GIVEN** 仓库拥有 12 个活规范（`domain-01`..`domain-12`），且存在活跃变更正在修改 `domain-12`（通过 delta `specs/domain-12/` 或 `spec.md` 提及路径）
- **WHEN** 执行 `hooks/session-start.mjs --plain`
- **THEN** 输出卡片中 MUST 包含 `[domain-12]` 的不变量，且整体卡片仍保持紧凑（不全部倾倒 12 个域）

#### Scenario [S5]: 共享目录下查询精确归属文件不再被无关兄弟域 dirPrefixes 刷屏
- **GIVEN** `packages/admin-api/src/` 下 `auth.ts` 归属 `auth-security`、`reporting.ts` 归属 `billing-reporting`、`billing-service.ts` 归属 `quota-billing`
- **WHEN** 调用 `querySpecContext(repo, ['packages/admin-api/src/reporting.ts'])` 与 `querySpecContext(repo, ['packages/admin-api/src/brand-new.ts'])`
- **THEN** 查询精确归属的 `reporting.ts` 仅命中 `billing-reporting`（不再被 `auth-security` 等无关兄弟域通过 `directory prefix` 污染），而查询未归属新文件 `brand-new.ts` 仍正常通过 `dirPrefixes` 兜底命中

### Requirement: 差异行数统计免疫纯行尾 CRLF/LF 震荡
`workspace-diff` 统计已跟踪文件的变更行数时 MUST 传入 `--ignore-cr-at-eol`，防止 Windows 下仅发生 CRLF↔LF 行尾转换把少量改动放大为数百行变更并误触发 `STRICT` 级审查，同时不得忽略任何真实内容改动或行首缩进变动。

#### Scenario [S6]: 纯 CRLF↔LF 行尾翻转叠加 2 行业务修改不触发整文件行数暴涨
- **GIVEN** 一份已提交的 260 行 LF 生产文件在工作区被重写为 CRLF 并仅修改了其中 2 行非高危代码
- **WHEN** 调用 `inspectWorkspaceChanges` / `computeReviewPlan`
- **THEN** 统计的变更行数仅反映真实修改的少量行（远小于 500 行 `STRICT` 阈值），而真实新增高危内容仍正常检出

### Requirement: Monorepo 规范雷达去噪与跨域召回守恒
`spec-index` 关键词提取与匹配 MUST 过滤 Monorepo 容器目录词（`packages`/`crates`/`apps`/`pkg`/`cmd`/`internal`/`workspace`/`libs` 等），对反引号内的文件路径仅提取完整路径与文件主干（文件主干为通用名如 `index`/`mod`/`main` 时保留最近非通用父目录，同时排除无协议 MIME 串如 `application/json`），且对已有精确归属的具体目标文件仅以文件主干与完整路径参与弱关键词匹配，不得阻断跨域契约引用、符号引用与护栏作用域。

#### Scenario [S1]: Monorepo 共享目录不污染无关活规范且保留跨域契约召回
- **GIVEN** 多个活规范分别引用 `packages/admin-api/src/auth.ts`、`packages/admin-api/src/reporting.ts`、`packages/auth/src/index.ts` 与 `application/json`
- **WHEN** 重建索引并对 `packages/admin-api/src/reporting.ts` 执行 `querySpecContext` 与 `findUncoveredSpecWarnings`
- **THEN** 仅命中真实归属活规范及显式跨域引用者（不因 `packages`/`crates`/`admin`/`api` 误命中无关活规范），混合查询 `[owned, unowned]` 与 `packages/auth/src/index.ts` 的 `auth` 语义均完整保留

### Requirement: TDD RED 既有顶层测试垫片的多重集无损放行
`recordRedReceipt` 与 `verifyRedReceiptAtGreen` MUST 在 `outsideSkeleton` 保持一致的前提下，按多重集（`reason + statement` 计数）且经 `outsideSkeleton` 交叉验证放行 RED 阶段即已存在的合法顶层测试垫片（如 `const test = nodeTest as EachShim; test.each = ...`），同时 100% 拦截 GREEN 阶段新增、复制或改写的顶层遮蔽/重绑定/猴子补丁，以及篡改收据或旧版无基线收据。

#### Scenario [S2]: 既有 `test.each` 垫片追加测试通过且新增/复制/篡改遮蔽全量拦截
- **GIVEN** 测试文件在 RED 阶段已含 `const test = nodeTest as EachShim` 与 `test.each = ...`
- **WHEN** GREEN 阶段仅追加新测试块并实现生产代码，对比新增重复声明、改写垫片或伪造收据
- **THEN** 合法追加返回 `valid: true`，而重复声明、新增重绑定、改写垫片、无基线旧收据或伪造基线均 fail-closed 返回 `valid: false`

### Requirement: Pure MCP `specrule_new` 与 `TASKS_INCOMPLETE` 契约兼容引导
`specrule_new` MUST 保持既有 `noTasks` 可选默认语义与 CLI 对齐，并在工具描述与创建了 `tasks.md` 的成功响应（不含 `quick` 或 `noTasks: true`）以及 `TASKS_INCOMPLETE` 错误 `next` 字段中给出可执行指引。

#### Scenario [S3]: `specrule_new` 契约守恒与 `tasks.md` 精准提示
- **GIVEN** 通过 MCP 工具定义与执行器调用 `specrule_new`（分别测试 `full` 默认、`full + noTasks: true`、`quick`）及 `TASKS_INCOMPLETE` 错误提取
- **WHEN** 检查响应 `createdFiles` 与 `next`
- **THEN** `full` 默认仍生成 `tasks.md` 并附带勾选/跳过指引，`quick` 与 `noTasks: true` 不附带 `tasks.md` 提示，`TASKS_INCOMPLETE` 返回可执行 `next`

### Requirement: `RENAMED Requirements` 解析报错明确边界与标准示例
`parseDeltaSpec` 在 `## RENAMED Requirements` 中遇到不可解析行（如需求标题、正文或 `#### Scenario:`）时 MUST 保留既有错误前缀并明确说明仅应写 `- FROM:` / `- TO:` 成对条目且正文修改须移至 `## MODIFIED Requirements`。

#### Scenario [S4]: `RENAMED` 报错清晰提示边界且不破坏既有合法语法
- **GIVEN** `## RENAMED Requirements` 内误写 `### Requirement:` 或正文，对比合法 `- FROM: ### Requirement: Old` / `- TO: ### Requirement: New` + `### Invariant:`
- **WHEN** 调用 `parseDeltaSpec`
- **THEN** 错误信息保留既有前缀并包含 `## MODIFIED Requirements` 与 `- FROM:`/`- TO:` 示例，合法语法 0 报错解析

### Invariant: 确定性安全门禁与用户正文不可逆保护

### Invariant: 任何 Delta 合并绝不得静默删减活规范 `Invariant`，任何 Windows 长路径 Worktree 清理兜底绝不得删除主树、未登记目录或符号链接目标，任何 RED 诊断优化绝不得放松 `v0.7.1` 外链 `node_modules` 安全拦截，且 `finish` 绝不得静默覆写同指纹有效审查结论。

### Invariant: 纯重构零语义漂移不变量

### Invariant:
- `specrule doctor --fix` MUST 严格限定白名单范围（仅托管适配器/Hook/排除块同步与保留既有 `contractTests` 基线的 `spec-index.json` 重建），严禁修改业务源码、`tests/`、`.gitignore`（`--local` 下严禁修改任何 Git 已跟踪文件）、竞争计划目录或活跃变更，且绝不绕过任何验证门禁或掩盖剩余 `fail` 退出码。

### Invariant: always() 绝不弱化人工取消与真实失败防线

### Invariant: Lossless Living-Spec Split Conservation and Zero-Regression Post-Compaction Enforcement

### Invariant: Delta 护栏合并 MUST 复用 `spec-guardrails-parser.ts` 且 fail-closed 绝不静默削弱或丢弃既有护栏，备份迁移绝不向仓库内写入 `.backup/` 或引入符号链接逃逸。

### Invariant: `specrule mcp` MUST 严禁引入新运行时依赖、严禁修改 `src/index.ts` 冻结门面导出、严禁向 `stdout` 输出任何非 JSON-RPC 帧字节、严禁通过 MCP 暴露或透传任何特权豁免/命令注入开关或放行 `projectRoot`/已登记 worktree 之外的 `cwd` 路径。

### Invariant: 活规范雷达按护栏作用域命中只读共享库或全局 `specrule-forbid` 时，绝不得向未命中且非生产文件泄漏无关护栏，且只读外部共享库绝不得触发误报 `UNCOVERED_SPEC_REQUIREMENT`；MCP 诊断展开绝不得越过脱敏边界或误把用户测试输出中的大写标识符当作 SpecRule 错误码。

### Invariant: `buildEffectiveEntries` 绝不得仅凭 `fs.existsSync` 放行软链、目录联接（junction）、隐藏目录或穿越键对应的陈旧 `spec-index.json` 缓存条目；MCP 脱敏器绝不得在 `Bearer` Base64 token 后残留 `=` 填充或在 `failedCmd.label` 中泄漏 ANSI/路径/凭据。

### Invariant: 零误杀、零安全降级与长程大仓稳定性不变量
- 正则字面量跳过、多语言探针按栈分流、批量 `git cat-file`、活跃域优先注入、共享目录 `dirPrefixes` 精确消歧与 `--ignore-cr-at-eol` 均 MUST NOT 放行任何真实高危代码、违例护栏、未授权同栈命令或缺失的红灯断言。

### Invariant: Wave 8 精准度与交互修补不得削弱既有安全门禁与公开契约
- 绝不得因 Monorepo 去噪漏检真实跨域契约引用、符号引用或护栏作用域；绝不得因基线测试垫片放行引入多重集重复声明或篡改收据白名单绕过；绝不得擅自翻转 `specrule_new` 的 `noTasks` 默认契约。
