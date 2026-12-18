## ADDED Requirements

### Requirement: Read-Only Multi-Repository Shared Spec Stores and Host-Agnostic Parallel Subagent Skills
SpecRule SHALL support optional read-only `stores:` entries in `specrule/config.yaml` (local directory paths or read-only shallow-cloned Git repos reusing host Git credentials) without adding new top-level CLI commands (reusing `specrule update`, `specrule context`, and `specrule doctor`). Store snapshots SHALL live exclusively under `specrule/.stores/<name>/` (excluded from workspace fingerprints and Git tracking) with SHA locks in `specrule/stores.lock`. Synced external `Invariant`s SHALL be injected under the `store:<name>/` namespace across `spec-index.json`, `specrule context`, `specrule new`, and verification briefs. Pull failures on `specrule update` without cache SHALL fail closed, while local consumption (`context`/`verify`/`finish`) SHALL degrade with warnings unless `workflow.storesOnMissing: error`. Bundled `specrule-worktree` and `specrule-execute` skills SHALL codify the host-agnostic parallel subagent decomposition protocol, and total CLI subcommands SHALL NOT exceed 23.

#### Scenario [S1]: 本地路径与只读 Git 仓库 `stores:` 同步缓存至 `specrule/.stores/` 并写入 `specrule/stores.lock`
- **GIVEN** `specrule/config.yaml` 配置了一个本地路径 store（`path: "../shared-specs"`）与一个本地裸 Git 规范仓 store（`git: "file:///..."`）
- **WHEN** 执行 `specrule update`（并验证 `specrule/.stores/` 与 `specrule/stores.lock`）
- **THEN** 两个 store 的只读快照均同步至 `specrule/.stores/<name>/`，`specrule/stores.lock` 记录精确内容/提交 SHA，工作区指纹 `computeWorkspaceFingerprint` 不受 `.stores/` 缓存变化污染，且仓库根绝无 `.specrule/` 目录

#### Scenario [S2]: 外部共享规范不变量按 `store:<name>/` 命名空间自动注入 `spec-index.json`、`specrule context` 与 `specrule new`
- **GIVEN** 已同步包含 `auth/spec.md`（声明 `### Invariant: 所有内部服务必须校验 X-Tenant-ID`）的共享 store `platform`
- **WHEN** 运行 `specrule context src/auth/handler.ts --json` 或 `specrule new add-sso --mode full --no-tasks`
- **THEN** 共享不变量以 `store:platform/auth` 命名空间与 `source: store:platform@<sha>` 出现在查询结果与新变更提醒中，且不会尝试反向写回外部 store

#### Scenario [S3]: Stores 拉取硬失败与消费软降级边界（`update` 无缓存报错 vs `context` 离线降级告警）
- **GIVEN** `specrule/config.yaml` 配置了不可达的 Git store（无本地缓存）
- **WHEN** 分别运行 `specrule update`（显式拉取）与 `specrule context --json`（日常消费）
- **THEN** `specrule update` 无缓存拉取失败时返回非零退出码；若此前已有缓存快照则 `update` 保留旧缓存并告警；日常 `context` 在默认配置下对缺失缓存仅告警不阻塞本地流程（设 `storesOnMissing: error` 时按需报错）

#### Scenario [S4]: `specrule doctor` 报告已配置 Stores 同步健康状态，并拒绝非法 store 名称（路径穿越）
- **GIVEN** 配置了有效 store 或含 `../escape` 非法名称的 store
- **WHEN** 运行 `specrule doctor --json` 与 `syncSpecStores`
- **THEN** 合法已同步 store 在 `doctor` 中显示 `ok`（未同步显示 `warn`）；非法 store 名称被安全过滤/拒绝绝不发生目录穿越

#### Scenario [S5]: 总 CLI 子命令数严守 ≤23 上限，且 `specrule-worktree` / `specrule-execute` 升级宿主无关子代理并发协议
- **GIVEN** 编译后的 `v0.6.0` CLI 与更新后的内置技能文档
- **WHEN** 检查 `createProgram().commands` 数量、`specrule --help` 分组及 `skills/specrule-worktree/SKILL.md`、`skills/specrule-execute/SKILL.md`
- **THEN** 顶级子命令总数 `<= 23`（核心 5 命令分组不变），且技能明确定义主对话规划分片 → `[files:]`/`--touch` 写集校验 → 宿主原生子代理隔离 worktree RED→GREEN → `worktree merge` → `finish` 协议

### Invariant: Stores 严格只读（绝不向外部仓库写入或推送），所有缓存严格收拢于 `specrule/.stores/` 与 `specrule/stores.lock` 内，命令总数不超过 23 且既有 99 项单测 100% 零回归。
