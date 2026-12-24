# Delta Spec: spec-engine

## ADDED Requirements

### Requirement: Release 流水线 macOS 队列饿死与真实失败权威 fail-closed 分离
`.github/workflows/release.yml` MUST 保持受支持的 `macos-latest` 镜像并将 macOS 验证拆为独立 Job `verify-macos`（`needs: wait-for-ci`、`ref: ${{ needs.wait-for-ci.outputs.target_sha }}`、执行与 Linux/Windows 等价的完整 `typecheck`/`lint:size`/`lint:cycles`/`build`/`npm test`/`doctor`/`validate` 门禁）；`publish` MUST 依赖 `needs: [verify, verify-macos]` 并在任何打包/发布步骤之前执行权威 fail-closed GitHub API 核验（按当前 `GITHUB_RUN_ATTEMPT` 查询 `/jobs?per_page=100` 且带短暂退避重试）：仅在 `verify` 全绿且 `verify-macos` 为 `success`，或精确唯一匹配到 `status === 'completed' && conclusion === 'cancelled' && !runner_name && steps.length === 0` 且 `total_count <= jobs.length` 时允许发布，并在 `release-notes.md` 诚实披露队列未分配状态；任何真实 `failure`、中途超时/取消（`steps.length > 0` 或存在 `runner_name`）、分页截断、非唯一匹配或 API 错误 MUST 严格 `exit 1` 阻断。

#### Scenario [S1]: release.yml 合法拆分 verify 与 verify-macos 且保持完整 3-OS 覆盖与 0.11.2 版本锁
- **WHEN** 解析 `.github/workflows/release.yml`、`package.json` 及四份根插件清单
- **THEN** YAML 解析无错，`verify` 覆盖 `ubuntu-latest`/`windows-latest`、`verify-macos` 覆盖 `macos-latest` 且依赖 `wait-for-ci` 并 checkout `target_sha`，`publish` 声明 `needs: [verify, verify-macos]` 且不使用易丢值的 `outputs.booted`，全部版本号锁死为 `0.11.2`

#### Scenario [S2]: publish 首步权威 API 分类器放行 0 步无 runner 队列取消并严格阻断中途超时、真实失败与分页截断
- **WHEN** 直接执行嵌入在 `.github/workflows/release.yml` `publish` 首步的 Node 分类脚本，分别输入“精确唯一 0 步空 runner 队列取消”正向载荷与“中途 30m 超时（有 runner/steps）”、“真实 failure”、“分页截断（total_count > jobs.length）”、“非唯一/缺失 job”、“仍 in_progress”五类负向载荷
- **THEN** 仅正向载荷返回 `STARVED_CONFIRMED`；全部五类负向载荷分别返回 `RETRY:` 或 `FAIL_CLOSED:`，绝不误放行

## Invariants

### Invariant: 绝不因弹性机制放行任何真实 macOS 失败或中途超时
`publish` 必须对 `verify-macos` 的任何 `failure`、已分配 runner 的中途超时/取消、分页截断或 API 异常严格 fail-closed，且在队列饿死放行时必须在 Release Notes 中诚实披露。
