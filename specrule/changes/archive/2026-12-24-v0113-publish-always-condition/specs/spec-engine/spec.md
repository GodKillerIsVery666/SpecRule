# Delta Spec: spec-engine

## ADDED Requirements

### Requirement: publish 条件采用 always() 配合最小排队时长防人工短时取消绕过
`.github/workflows/release.yml` 中 `publish.if` MUST 使用 `always() && needs.verify.result == 'success' && (needs.verify-macos.result == 'success' || needs.verify-macos.result == 'cancelled')`（禁止使用在上游 `cancelled` 时恒为 `false` 的 `!cancelled()`），同时 `macos_gate` 分类器 MUST 额外校验 `completed_at - created_at >= 600000`（>=10 分钟队列超时），对短时人工取消（如 30 秒）或缺失时间戳严格返回 `FAIL_CLOSED:`。

#### Scenario [S1]: publish.if 使用 always() 而非 !cancelled() 且全仓锁定 0.11.3
- **WHEN** 解析 `.github/workflows/release.yml` 与全仓版本清单
- **THEN** `publish.if` 包含 `always() &&` 且不包含 `!cancelled()`，全仓版本锁死为 `0.11.3`

#### Scenario [S2]: macos_gate 放行 15 分钟平台排队取消并严格阻断短时人工取消与无效时间戳
- **WHEN** 向嵌入的 `macos_gate` Node 分类器分别输入 15m01s（901s）零步无 runner 排队取消载荷，以及 30s 短时人工取消、缺少 `created_at`/`completed_at` 两类负向载荷
- **THEN** 901s 平台排队取消返回 `STARVED_CONFIRMED`，30s 短时取消与缺失时间戳均返回 `FAIL_CLOSED:`

## Invariants

### Invariant: always() 绝不弱化人工取消与真实失败防线
`publish` 使用 `always()` 时，必须在 `macos_gate` 中同时校验 `verify` 全绿、`runner_name === ''`、`steps.length === 0` 与排队时长 `>= 600000ms`，防止短时人工取消绕过发布门禁。
