# Delta Spec: tool-adapters

## MODIFIED Requirements

### Requirement: Read-Only Multi-Repository Shared Spec Stores and Host-Agnostic Parallel Subagent Skills
SpecRule SHALL support optional read-only `stores:` entries in `specrule/config.yaml` (local directory paths or read-only shallow-cloned Git repos reusing host Git credentials) without adding store-specific top-level CLI commands (reusing `specrule update`, `specrule context`, and `specrule doctor`). Store snapshots SHALL live exclusively under `specrule/.stores/<name>/` (excluded from workspace fingerprints and Git tracking) with SHA locks in `specrule/stores.lock`. Synced external `Invariant`s SHALL be injected under the `store:<name>/` namespace across `spec-index.json`, `specrule context`, `specrule new`, and verification briefs. Pull failures on `specrule update` without cache SHALL fail closed, while local consumption (`context`/`verify`/`finish`) SHALL degrade with warnings unless `workflow.storesOnMissing: error`. Bundled `specrule-worktree` and `specrule-execute` skills SHALL codify the host-agnostic parallel subagent decomposition protocol, Core Workflow (Daily 5) and 10 bundled skill directories SHALL remain unchanged, and total CLI subcommands SHALL NOT exceed 25 (including `handoff` and `git-guard`).

#### Scenario [S6]: 总 CLI 子命令数严守 ≤25 上限（核心 5 命令与 10 个技能目录不变）
- **WHEN** 检查编译后的 `createProgram().commands` 数量、技能目录数与 `specrule --help` 分组
- **THEN** 顶级子命令总数 `<= 25`（新增仅限 `handoff` 与 `git-guard`），核心 5 命令分组与 10 个技能目录严格不变
