## ADDED Requirements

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

### Invariant: `specrule worktree merge --clean` 绝不得导致 `computeReviewPlan` 绕过 `STRICT` 审查门禁或丢失 `spec-index.json` 路径/契约绑定，且精准合并区间绝不得把无关主分支提交混入当前变更。
