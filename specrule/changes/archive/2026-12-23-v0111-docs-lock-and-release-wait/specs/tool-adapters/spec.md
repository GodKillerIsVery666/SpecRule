# Delta Spec: tool-adapters

## ADDED Requirements

### Requirement: 双语 README 命令数动态锁死与 Release wait-for-ci 队列饿死区分
`tests/docs-consistency.test.ts` MUST 动态读取 `src/cli.ts` 子命令总数，并同时锁死 `ARCHITECTURE.md`、`README.md` 与 `README_en.md` 的子命令计数；`.github/workflows/release.yml` 的 `wait-for-ci` MUST 在 CI run 标为 `failure` 时进一步核验 `/runs/{id}/jobs?per_page=100`，仅在所有已执行 job 全部通过且非绿 job 均为未启动平台排队取消（`cancelled`、`runner_name` 为空、`steps.length === 0`）时放行至 Release 自身 3-OS 门禁，对任何真实失败、超时、中途取消或空 `jobs` 严格阻断。

#### Scenario [S1]: 双语 README 与架构文档子命令数与 src/cli.ts 保持一致
- **WHEN** 运行 `tests/docs-consistency.test.ts` 校验 `src/cli.ts`、`ARCHITECTURE.md`、`README.md` 与 `README_en.md`
- **THEN** 三份文档均精确匹配 `src/cli.ts` 的 25 个子命令与 9 verified / 15 community 计数

#### Scenario [S2]: wait-for-ci 仅放行 0 步队列饿死且严格阻断真失败与中途取消
- **WHEN** 校验 `.github/workflows/release.yml` 的 `wait-for-ci` 分类逻辑在“Linux/Windows 全绿 + macOS 0 步无 runner 取消”与“真实 failure / 有 runner 中途取消 / 空 jobs”四组载荷下的输出
- **THEN** 前者返回 `RUNNER_STARVED:` 放行至 Release 3-OS 门禁，后三者均返回 `REAL_FAILURE:` 严格 fail-closed 阻断，且无 `|| echo "000"` 脏码拼接

## Invariants

### Invariant: Release 3-OS 验证门禁不可削弱
`wait-for-ci` 的队列饿死区分仅用于决定是否提前中止等待，绝不放行任何真实失败或中途取消的 CI，且 Release 自身 3-OS（Linux/macOS/Windows）验证门禁必须完整执行。
