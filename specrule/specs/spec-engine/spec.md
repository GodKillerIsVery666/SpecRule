# Specification: spec-engine

Core deterministic specification parsing, idempotent delta merging, unified diff preview, content-tree fingerprinting, verification evidence, two-stage review gating, and workspace visualization.

<!-- specrule-contracts: tests/cli.test.ts, tests/v0120-lossless-spec-split.test.ts, tests/v0120-post-compaction-eval.test.ts, tests/v0125-crucible-hardening.test.ts, tests/v040-features.test.ts, tests/v050-features.test.ts, tests/v051-features.test.ts, tests/v052-features.test.ts, tests/v053-features.test.ts, tests/v058-hardening.test.ts, tests/v060-worktree-stores.test.ts, tests/v061-probe-mounts-subagent.test.ts -->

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

### Requirement: `RENAMED Requirements` 解析报错明确边界与标准示例
`parseDeltaSpec` 在 `## RENAMED Requirements` 中遇到不可解析行（如需求标题、正文或 `#### Scenario:`）时 MUST 保留既有错误前缀并明确说明仅应写 `- FROM:` / `- TO:` 成对条目且正文修改须移至 `## MODIFIED Requirements`。

#### Scenario [S4]: `RENAMED` 报错清晰提示边界且不破坏既有合法语法
- **GIVEN** `## RENAMED Requirements` 内误写 `### Requirement:` 或正文，对比合法 `- FROM: ### Requirement: Old` / `- TO: ### Requirement: New` + `### Invariant:`
- **WHEN** 调用 `parseDeltaSpec`
- **THEN** 错误信息保留既有前缀并包含 `## MODIFIED Requirements` 与 `- FROM:`/`- TO:` 示例，合法语法 0 报错解析

### Requirement: 活规范索引同源一致与回滚守恒（LEAD-1 / HB-1 / HB-3）
`updateSpecIndex`、`inspectSpecIndexHealth`、`repairSpecIndexSafely`、`executeSpecSplit` 与 `buildEffectiveEntries` MUST 复用同一套规范化规则计算 `keywords`（含扩齐 `crates|libs|apps|services|cmd|internal` 的死路径过滤）、`guardrailScopes`（按作用域编译提取）与上限 32 条的新近优先 `aliases`（且不得将活规范中从未存在过的虚构示例路径塞入 `aliases`）；`buildEffectiveEntries` MUST NOT 在活规范已清空不变量时滞留陈旧缓存；`archiveChange` 在移动目录失败回滚时 MUST 同步恢复 `specrule/spec-index.json`。

#### Scenario [S1]: `finish` → `doctor` 零漂移且 `guardrailScopes` 与回滚 100% 守恒
- **GIVEN** 含虚构示例路径（`src/FakeExample.java`、`crates/fake/lib.rs`）与作用域护栏（`specrule-forbid`）的活规范
- **WHEN** 依次执行 `updateSpecIndex`、`inspectSpecIndexHealth`、`repairSpecIndexSafely` 与 `executeSpecSplit`
- **THEN** `inspectSpecIndexHealth` 立即报 `ok` 零漂移，`guardrailScopes` 在 `doctor --fix` 与 `sync --split` 后完整保留，虚构路径不污染 `aliases` 且 `aliases.length <= 32`，`buildEffectiveEntries` 不滞留已删不变量与陈旧关键词

### Requirement: Diff-to-Test 基线区间全覆盖与负向断言精准统计（LEAD-2 / HB-2）
`computeDiffToTestAudit` MUST 支持接收 `{ changeId, baseSha, baseTree, mergedCommits }`，通过 `resolveVerifiedBaselineDiffRange` 与 `resolveMergedCommitDirectGaps` 覆盖分支前置 RED 提交、切片合并区间与合并后直接提交；当本变更无新增测试正文时 MUST 返回 `addedNegativeAssertions = 0`，不得回退扫描全仓既有测试。

#### Scenario [S2]: 经典 Worktree 前置 RED 提交计入测试增量且纯生产改动不误报全仓负向断言
- **GIVEN** 变更先在主干提交 3 个新 RED 测试文件再经 `worktree merge` 合并切片生产代码，或一个零测试新增的纯生产改动
- **WHEN** 调用 `computeDiffToTestAudit(projectRoot, { changeId, baseSha, baseTree, mergedCommits })`
- **THEN** 前置 RED 测试文件被完整计入 `changedTestFiles` 与 `addedTestCases`（并可检出前置测试删减），纯生产改动返回 `addedNegativeAssertions === 0`

### Requirement: 盲探针变更级路径提示与仓根 `.probes/` 隔离巡检（LEAD-6 / H-7）
`probeFileHint(lang, changeId?)` 在传入 `changeId` 时 MUST 返回完整路径 `specrule/changes/<changeId>/.probes/<file>`；当变更 `.probes/` 为空但仓库根目录存在 `.probes/` 时 `staticAuditProbeFiles` MUST 给出精准目录错位提示；`doctor` MUST 对仓根残留 `.probes/` 发出只读 `warn` 告警（绝不自动删除）；`isProductionSourcePath` MUST 仅通过 `specrule/` 排除规范目录 `specrule/changes/<id>/.probes/*`，严禁对 `specrule/` 之外的任意游离 `.probes/`（如仓根 `.probes/__sr_probe_evil.rs`、`app/.probes/__sr_probe_evil.py`、`src/.probes/*`）豁免生产审计与 `specrule-forbid` 护栏（已由测试路径规则纳管的 `.test.*`/`.spec.*` 除外）。

#### Scenario [S1]: 仓根与子目录游离 `.probes/` 非测试源码绝不绕过生产审计与 `specrule-forbid`，仅规范 `specrule/changes/<id>/.probes/*` 豁免
- **GIVEN** 仓根 `.probes/__sr_probe_evil.rs`、`app/.probes/__sr_probe_evil.py`、`packages/app/.probes/__sr_probe_evil.rs` 与规范 `specrule/changes/chg-1/.probes/__sr_probe_adversarial.rs`
- **WHEN** 调用 `isProductionSourcePath`、`computeReviewPlan` 与 `checkForbidGuardrails`
- **THEN** 所有 `specrule/` 之外的非测试 `.probes/*` 文件均返回 `isProductionSourcePath === true`，触发 `STRICT` 升级与 `specrule-forbid` 拦截；仅 `specrule/changes/<id>/.probes/*` 返回 `false`

#### Scenario [S2]: 完整路径提示、错位诊断与 `doctor` 仓根 `.probes/` 告警持续生效
- **GIVEN** 仓库根目录误建 `.probes/__sr_probe_stray.rs` 且变更目录 `.probes/` 为空
- **WHEN** 调用 `probeFileHint('rust', 'chg-1')`、`staticAuditProbeFiles` 与 `specrule doctor`
- **THEN** `probeFileHint` 含 `specrule/changes/chg-1/.probes/`，`staticAuditProbeFiles` 报错明确提示移出仓根 `.probes/`，`doctor` 报出 `warn`

### Requirement: 空脚手架阶段推断与阶段卡底行保活（LEAD-3 / H-4）
`getChangeSummary` / `inferPhaseAndNextStep` 对 `full` 模式仍含模板占位符的变更 MUST 停留在 `propose` 阶段，对已填规范但 `--no-tasks` 且 `requireTdd !== false` 尚无 RED 凭证与有效验证取证的变更 MUST 停留在 `execute` 阶段（不再误标 `Execute ✔`）；`renderPhaseBrief` 在 12 行上限裁剪时 MUST 优先保留尾行 `Next:`。

#### Scenario [S4]: 空 `full --no-tasks` 脚手架不误标 `Execute ✔` 且长护栏不吞 `Next:`
- **GIVEN** 刚由 `specrule new <id> --mode full --no-tasks -c demo` 创建的空变更、填入真实规范后的未验证变更、以及含 12+ 条护栏的阶段卡
- **WHEN** 调用 `getChangeSummary` 与阶段卡渲染函数
- **THEN** 空脚手架阶段为 `propose`，填完规范后无 RED 时阶段为 `execute`，阶段卡裁剪后始终包含 `Next:` 行

### Requirement: 失败类检查清单领域精准化与样式文件仅免计行数（LEAD-4）
`detectBehaviorDomains` MUST 去除 `\r\n`/`.split(`/`store`/`rate` 等泛化误匹配，避免纯 HTTP/Rust 存储代码误触发 CSV 与支付并发模板噪声；纯样式表（`.css`/`.scss`/`.sass`/`.less`）仅豁免 `changedProductionLines`（`sizeFloor` 行数统计），`.html` 与 `.js` MUST 继续留在 `productionFiles` 接受完整安全与护栏审查；Delta 模板 MUST 提示“未变不变量无需重复抄写”。

#### Scenario [S5]: 消除 HTTP/Rust 误报噪声同时保持 `.html` 安全审查
- **GIVEN** 含 `\r\n`/`.split(`/`JournalStore` 的 Rust HTTP 变更、以及同时修改 `.css`（300 行）与 `.html` 的前端变更
- **WHEN** 调用 `detectBehaviorDomains`、`computeReviewPlan` 与 `renderDeltaSpecTemplate`
- **THEN** 纯 HTTP/Rust 不误报 CSV 或支付并发检查项，真实 CSV/并发原语正常命中；`.css` 不抬高 `changedProductionLines` 而 `.html` 留在 `productionFiles`；Delta 模板包含不变量防重复提示

### Requirement: Fenced-Safe Placeholder Detection and Phase Precedence
`getChangeSummary` / `inferPhaseAndNextStep` in `src/core/change-manager/lifecycle.ts` MUST mask Markdown fenced code blocks (`maskMarkdownFencedCodeBlocks`) before checking placeholder markers and MUST only keep a `full --no-tasks` change in `propose` when `evidenceStatus === 'missing' && !hasRedReceipt`.

#### Scenario [S2]: Ignores placeholder markers inside fenced code blocks and never regresses recorded RED/evidence
- **WHEN** a `full --no-tasks` delta spec cites template placeholder markers inside a fenced code block, or already has a `.red-receipt.json`
- **THEN** `getChangeSummary` does NOT trap the change in `propose`

### Requirement: Gradle Plural `*Tests` Guard Parity and Legacy Alias Hygiene
`inspectConfiguredJvmCommand` in `src/core/probe-runner/jvm-cmd-inspect.ts` MUST recognize plural Gradle `*Tests` tasks (`:service-a:allTests`) identically to `module-mismatch.ts` so `-q`, `-m`, and `-x`/`--exclude-task` are blocked consistently. `doctor-spec-index.ts` MUST bound `existingAliases` before checking drift and prune foreign-extension legacy prose aliases during safe repair without dropping same-language renamed aliases.

#### Scenario [S3]: Enforces Gradle plural `*Tests` flags in `inspectConfiguredJvmCommand` and prunes foreign-extension legacy aliases
- **WHEN** `inspectConfiguredJvmCommand` inspects `./gradlew :service-a:allTests` with `-m`, `-q`, or `-x :service-a:allTests`, or `repairSpecIndexSafely` repairs an index containing `src/FakeController.java` alongside live `.ts` paths
- **THEN** `isGradleTest` and the corresponding violation flags are `true`, and foreign-extension legacy aliases are pruned while same-language aliases are retained

### Requirement: Win32 Extended-Length and UNC Dotnet Path Normalization
`normalizeAbsPosix` and `extractDotnetScopedPrefixes` in `src/core/probe-runner/module-mismatch.ts` MUST strip Win32 `\\?\` / `\\?\UNC\` extended-length prefixes before path comparison and recognize backslash-rooted / UNC `.csproj` paths as absolute filesystem targets.

#### Scenario [S2]: Strips Win32 `\\?\` prefixes and rejects mismatched backslash-rooted/UNC `.csproj` targets
- **WHEN** `assertProbeDirMatchesConfiguredCommand` receives `dotnet test \\?\C:\repo\Other.Tests\Other.Tests.csproj` or `dotnet test \\server\share\Other.Tests\Other.Tests.csproj` against `Core.Tests`
- **THEN** cross-module mismatches throw `PROBE_INVALID` and matching `\\?\` paths under `projectRoot` pass cleanly

### Requirement: Fenced-Safe Evidence Parsing and Anti-Breakout Output Fencing
`parseEvidenceStatus` in `src/core/spec-evidence-parser.ts` MUST mask Markdown code blocks via `computeBlockCodeLineMask` before scanning `### Verification Run`, `- Workspace Fingerprint`, `- Spec Validation`, and command PASS/FAIL lines, and MUST reject unanchored Markdown fingerprints (`return 'unverified'`) whenever `options.strictFingerprint === true && options.metaVerifiedFingerprint === null`. `formatEvidenceEntry` in `src/core/verifier.ts` MUST use a backtick fence strictly longer than any backtick run inside `outputTail` so malicious test output cannot break out of the fenced block.

#### Scenario [S1]: Blocks spoofed `### Verification Run` inside fenced test output and rejects null meta fingerprint in strict mode
- **WHEN** a failing `evidence.md` contains a spoofed `### Verification Run` + `PASS` + current fingerprint inside test output (even containing triple backticks), or `metaVerifiedFingerprint` is explicitly `null` under `strictFingerprint: true`
- **THEN** `formatEvidenceEntry` wraps triple-backtick output in a `>=4`-backtick fence and `parseEvidenceStatus` returns `'failed'` (never `'valid'`) and `'unverified'` when `metaVerifiedFingerprint === null`

### Requirement: Multi-Attribute Lookback and Trailing Skip Attribute Detection
`scanScenarioTraceability` in `src/core/traceability/scenario-scan.ts` MUST scan up to 12 contiguous comment/attribute lines backward for non-Python tests AND scan forward across contiguous attribute lines (up to 6 lines before function/brace start) so trailing `#[ignore]`, `@Disabled`, or `[Ignore]` placed after `#[test]` / `@Test` / `[Fact]` marks the scenario as skipped.

#### Scenario [S2]: Detects trailing `#[ignore]` / `@Disabled` / `[Ignore]` and deep multi-attribute `[S1]` tags
- **WHEN** a Rust/Java/C# test places `#[ignore]`/`@Disabled`/`[Ignore]` on the line AFTER `#[test]`/`@Test`/`[Fact]` or stacks 4+ attributes between `// [S1]` and `#[test]`
- **THEN** `scanScenarioTraceability` marks the skipped test as `skipped: true` (failing traceability if no active test maps that scenario) and resolves tags stacked >2 lines above

### Requirement: Audited `## REMOVED Invariants` Lifecycle and REMOVED-Section Integrity
`parseDeltaSpec` MUST NOT collect invariants found inside `## REMOVED Requirements` into `delta.invariants`. `parseDeltaSpec` and `mergeDeltaSpec` MUST accept invariants-only deltas and support explicit `## REMOVED Invariants` (plus Chinese aliases `## 删除的不变量` / `## 移除的不变量`) with strict guardrails: exact NFKC normalized match only; mandatory non-empty reason (`>=8` non-whitespace chars); fail-closed denial (`INVARIANT_GUARDRAIL_REMOVAL_DENIED`) if the target invariant block contains a `specrule-forbid` or `specrule-require` directive; error on missing target unless `idempotent && allowAlreadyRemoved`; error on near-miss unknown invariant-removal H2 headings; removal applied BEFORE appending `delta.invariants`; and automatic escalation to `strict` review tier with explicit `REMOVED INVARIANT` lines in `.review-brief.md`.

#### Scenario [S3]: Prevents REMOVED-section invariant resurrection and enforces fail-closed `## REMOVED Invariants` with STRICT escalation
- **WHEN** a delta embeds `### Invariant:` inside `## REMOVED Requirements`, or declares `## REMOVED Invariants` targeting a prose invariant with valid reason, a missing invariant, an entry missing a reason, or a `specrule-forbid`-bearing invariant
- **THEN** `## REMOVED Requirements` invariants are never appended, valid prose invariant removal succeeds before additions and escalates `computeReviewPlan` to `strict` with brief outline, while missing targets, empty reasons, near-miss headings, and guardrail-bearing targets fail closed with errors

### Requirement: Fail-Closed HEAD Guardrail Baseline and Symlink-Safe Contract Test Reads
`checkForbidGuardrails` MUST NOT silently swallow git read errors when verifying the `HEAD` living-spec guardrail baseline on a Git repository (`HEAD` read failure emits a fail-closed violation). `checkLivingContractIntegrity` and `updateSpecIndex` MUST reject symlinked or out-of-repo `contractTests` paths instead of reading external files to satisfy `CONTRACT_TEST_SHRINK`.

#### Scenario [S4]: Blocks symlinked external contract test bypass and reports HEAD guardrail baseline read errors fail-closed
- **WHEN** a bound contract test path is replaced by a symlink pointing outside the repository, or `HEAD` living-spec guardrail inspection fails in a Git repo
- **THEN** `checkLivingContractIntegrity` reports a `CONTRACT_TEST_SHRINK` violation and `updateSpecIndex` refuses to bind symlinked test targets

### Requirement: Structured Working Agreements Extraction from `local-rules.md` and `project.md`
SpecRule MUST provide `collectWorkingAgreements` and `renderWorkingAgreementsBanner` in `src/core/working-agreements.ts` reading personal `specrule/local-rules.md` first (local-priority) and team `specrule/project.md` second (strictly under recognized agreement/constraint H2 sections: `Working Agreements`, `Hard Constraints`, `Engineering Conventions & Guardrails`, `Conventions`, `用户硬约定`, `工作约定`, `协作约定`, `工程约定与硬约束`, `工程约束与编码规范`, `硬约束`). Extraction MUST mask fenced code blocks and HTML comments, strip ANSI/control characters, deduplicate NFKC case-insensitively, enforce bounded per-item and total caps, and return `[]` for default placeholder-only templates.

#### Scenario [S1]: Extracts local-first working agreements while ignoring fenced blocks, HTML comments, and unrelated sections
- **WHEN** a repo defines `specrule/local-rules.md` with personal cost/workflow bullets and `specrule/project.md` with bullets under `## 工程约定与硬约束` alongside fenced code examples, HTML comments, and unrelated `## 技术栈与目录结构` bullets
- **THEN** `collectWorkingAgreements` returns `[local]` items first followed by `[project]` agreement bullets only, ignoring fenced blocks, HTML comments, and tech-stack bullets, with ANSI/control chars stripped

### Requirement: Compaction-Resilient Multi-Surface Injection (`session-start`, `handoff`, `new`, `context`)
Whenever non-empty working agreements exist, `buildHandoffSummary` / `renderHandoffMarkdown` MUST include `workingAgreements` at the highest section priority (before guardrails and invariants), `hooks/session-start.mjs` MUST inject a bounded `- Working Agreements (MUST follow): ...` line into its dynamic card, `specrule new` MUST echo the compact agreements banner, and `querySpecContext` (`specrule context`) MUST place working agreements in reserved critical-priority lines so line-budget truncation never silently drops them.

#### Scenario [S2]: Surfaces working agreements across handoff, session-start hook, new, and truncated context radar
- **WHEN** `specrule/local-rules.md` contains a cost/budget working agreement and a user runs `specrule handoff`, `hooks/session-start.mjs --plain`, `specrule new`, or `querySpecContext(..., { maxLines: 20 })`
- **THEN** all four surfaces prominently render the agreement without being truncated away

### Requirement: Symlink Fail-Closed, Handoff Write Protection, and Code-Fingerprint Isolation for `local-rules.md`
Both `src/core/working-agreements.ts` and `hooks/session-start.mjs` MUST reject symlinked or out-of-repo `specrule/local-rules.md` / `specrule/project.md` fail-closed without reading external targets. `writeHandoffFileSafely` MUST reject `--out specrule/local-rules.md` and `--out specrule/project.md`. `computeWorkspaceFingerprint` MUST exclude `specrule/local-rules.md` so editing private working agreements never stales verified code fingerprints.

#### Scenario [S3]: Rejects symlinked local-rules.md, blocks handoff overwrite, and keeps codeFingerprint invariant on local-rules edits
- **WHEN** `specrule/local-rules.md` points outside the repo via symlink/junction, or `writeHandoffFileSafely` targets `specrule/local-rules.md`, or a developer edits a real in-repo `specrule/local-rules.md`
- **THEN** symlinked files yield `[]` in both `collectWorkingAgreements` and `session-start.mjs`, `writeHandoffFileSafely` throws `INVALID_ARGUMENT`, and `computeWorkspaceFingerprint` stays identical before and after editing `specrule/local-rules.md`

### Requirement: Zero-Noise Default Behavior on Unconfigured Repositories
On a freshly initialized repository (`specrule init`) with no `specrule/local-rules.md` and untouched placeholder `specrule/project.md`, working agreements extraction MUST return `[]` and emit zero extra lines across `handoff`, `session-start.mjs`, `new`, and `context`.

#### Scenario [S4]: Emits zero working-agreement lines on default initialized repo
- **WHEN** a repo is initialized via `specrule init` without editing `specrule/project.md` or creating `specrule/local-rules.md`
- **THEN** `collectWorkingAgreements` returns `[]`, `buildHandoffSummary().workingAgreements` is `[]`, and `hooks/session-start.mjs --plain` omits any `Working Agreements` line

### Requirement: `specrule handoff --plain` 兼容选项、参数互斥与 Antigravity 插件清单写保护
`specrule handoff` MUST 接受 `--plain` 选项作为默认纯 Markdown 输出的显式别名（与 `session-start.mjs --plain` 参数约定保持一致，含顶部 `Working Agreements` 与变更上下文），并在同时传入 `--plain` 与 `--json` 时返回非零退出码与 `[HANDOFF_CONFLICTING_FLAGS]` 错误且严格零磁盘写入；`writeHandoffFileSafely` 的受保护路径正则 `FORBIDDEN_HANDOFF_OUT_RE` MUST 同时拦截 `.agents/plugins/specrule/plugin.json` 与 `.agents/plugins/specrule/hooks.json`。

#### Scenario [S1]: `specrule handoff --plain` 输出含工作约定的纯 Markdown 且与默认行为等价
- **WHEN** 在含私有 `specrule/local-rules.md` 与活跃变更的临时仓中分别运行 `specrule handoff` 与 `specrule handoff --plain`（以及 `specrule handoff --plain --temp`）
- **THEN** 二者均退出码 0、输出不含 ANSI 转义的纯 Markdown 摘要（包含 `Working Agreements` 条目与变更进度），`--plain --temp` 正常写入系统临时目录文件且仓库零污染

#### Scenario [S2]: `--plain --json` 互斥 fail-closed 零写入且 `--out` 拒绝覆盖 Antigravity 插件清单
- **WHEN** 运行 `specrule handoff --plain --json --out handoff-should-not-exist.md`，以及分别运行 `specrule handoff --out .agents/plugins/specrule/plugin.json` 与 `specrule handoff --out .agents/plugins/specrule/hooks.json`
- **THEN** `--plain --json` 返回非零退出码、stderr 包含 `HANDOFF_CONFLICTING_FLAGS` 且目标文件未被创建；两个 Antigravity 插件清单目标均被拒绝覆盖并保持原内容字节不变

### Invariant: 确定性安全门禁与用户正文不可逆保护

### Invariant: 任何 Delta 合并绝不得静默删减活规范 `Invariant`，任何 Windows 长路径 Worktree 清理兜底绝不得删除主树、未登记目录或符号链接目标，任何 RED 诊断优化绝不得放松 `v0.7.1` 外链 `node_modules` 安全拦截，且 `finish` 绝不得静默覆写同指纹有效审查结论。

### Invariant: 纯重构零语义漂移不变量

### Invariant:
- `specrule doctor --fix` MUST 严格限定白名单范围（仅托管适配器/Hook/排除块同步与保留既有 `contractTests` 基线的 `spec-index.json` 重建），严禁修改业务源码、`tests/`、`.gitignore`（`--local` 下严禁修改任何 Git 已跟踪文件）、竞争计划目录或活跃变更，且绝不绕过任何验证门禁或掩盖剩余 `fail` 退出码。

### Invariant: always() 绝不弱化人工取消与真实失败防线

### Invariant: Lossless Living-Spec Split Conservation and Zero-Regression Post-Compaction Enforcement

### Invariant: Delta 护栏合并 MUST 复用 `spec-guardrails-parser.ts` 且 fail-closed 绝不静默削弱或丢弃既有护栏，备份迁移绝不向仓库内写入 `.backup/` 或引入符号链接逃逸。

### Invariant: 索引规范化、基线审计补齐与噪声收紧绝不得削弱 `.html`/`.js` 安全扫描、不得在 `delta-merger`/`spec-split` 引入模糊不变量删除、且不得自动删除用户仓根 `.probes/` 文件。

### Invariant: `jvm-cmd-inspect.ts` 与 `module-mismatch.ts` 对 Gradle 测试任务的识别模式必须保持单复数完全一致。

### Invariant: 除规范目录 `specrule/changes/<id>/.probes/` 外，严禁因 `.probes/` 目录名豁免任何非测试源码文件的生产审计、`STRICT` 风险分档与 `specrule-forbid` 护栏扫描。

### Invariant: `parseEvidenceStatus` 必须始终先屏蔽围栏代码块再解析验证头与结果，严禁测试输出通过 stdout 伪造 `Verification Run` 或 `PASS`。

### Invariant: `## REMOVED Invariants` 严禁删除任何包含 `specrule-forbid`/`specrule-require` 机械护栏的不变量块，且必须精确匹配、附带审计理由并强制升级 `strict` 审查。

### Invariant: `specrule/local-rules.md` 与 `specrule/project.md` 的工作约定读取必须始终拒绝软链/仓外逃逸、屏蔽围栏代码块与 HTML 注释、并限制输出体积；修改 `specrule/local-rules.md` 绝不得污染代码指纹 `computeWorkspaceFingerprint`。

### Invariant: 未配置任何非占位工作约定的默认初始化仓库必须保持零额外噪音输出（向后 100% 兼容既有契约）。

### Invariant:
- `specrule handoff --plain` 与 `--json` 互斥时必须先于任何 `--out`/`--temp` 落盘前 fail-closed 中止，且 `FORBIDDEN_HANDOFF_OUT_RE` 必须覆盖 `.agents/plugins/specrule/` 下全部插件清单、钩子与规则文件。
