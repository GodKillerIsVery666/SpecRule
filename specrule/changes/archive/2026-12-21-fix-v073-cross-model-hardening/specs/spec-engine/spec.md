# Delta Spec: spec-engine

## ADDED Requirements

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

### Invariant: 任何 Delta 合并绝不得静默删减活规范 `Invariant`，任何 Windows 长路径 Worktree 清理兜底绝不得删除主树、未登记目录或符号链接目标，任何 RED 诊断优化绝不得放松 `v0.7.1` 外链 `node_modules` 安全拦截，且 `finish` 绝不得静默覆写同指纹有效审查结论。
