## ADDED Requirements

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

### Invariant: 严禁在仓库根创建 `.specrule/` 隐藏目录；Worktree 与写集编排不得破坏单分支常规 `quick`/`full` 流程，且对脏工作树与合并冲突必须 fail-closed 保护主工作区。
