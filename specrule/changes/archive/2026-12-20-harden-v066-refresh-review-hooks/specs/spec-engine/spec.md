# Delta Spec: spec-engine

## ADDED Requirements

### Requirement: Full-Gate Zero-Side-Effect Post-Review Refresh
`verify --refresh-review` 与 `refreshReviewAfterImportantFix` SHALL 将审查快照升级为 `version: 2`（绑定 8 语言 `countTestCases`、`artifactsFingerprint`、`livingSpecsHash` 及 `redReceipt` 哈希），拒绝旧版 `version < 2` 快照，在一次原子落盘前强制校验规格/活规范未篡改、场景 100% 追溯、RED 回执未删除且守恒有效，并在任一门禁拒绝时保证 `.specrule.yaml`、`.reviewed-snapshot.json` 与 `spec-index.json` 逐字节不变。

#### Scenario [S1]: 拒绝审后篡改规格/活规范、新增未映射场景及删除非 JS 测试或 RED 回执，且允许合法 tasks.md 勾选与有界热修
- **GIVEN** 一个已通过 `standard` 审查并记录 `version: 2` 快照的 Python 变更
- **WHEN** 审后分别尝试 ① 修改 delta `spec.md` 削弱 `Invariant`、② 修改 `specrule/specs/` 活规范、③ 新增未映射 `[S9]`、④ 删除 Python 测试函数 `def test_*`、⑤ 删除 `.red-receipt.json`、⑥ 对旧 `version: 1` 快照调用 `--refresh-review`；以及 ⑦ 仅勾选 `tasks.md` 并做 <=40 行合法热修
- **THEN** 攻击 ①–⑥ 全部被拒绝（`REVIEW_REFRESH_DENIED`）且 `.specrule.yaml`、`.reviewed-snapshot.json` 与 `spec-index.json` 逐字节保持不变；合法场景 ⑦ 成功刷新并二次刷新被拒绝

### Requirement: Real-Time Symlink-Safe Bounded PreToolUse Hook
`hooks/pre-tool-guard.mjs` SHALL 向上定位仓库根并直接以 `specrule/config.yaml` 为 `guardMode` 实时真源，通过最深已存在祖先 `realpathSync.native` 归一化目标路径（防止 `docs/./plans/`、symlink/junction 绕过且不误拦仓库外路径），并在 stdin 超过 2MB 时于 `block` 模式下显式 fail-closed 提示、于 `warn` 模式下安全告警不崩溃。

#### Scenario [S2]: 实时生效 block 模式、阻断路径归一化/junction 绕过与超限 stdin，同时放行仓库外路径与支持子目录 cwd
- **GIVEN** 刚将 `specrule/config.yaml` 改为 `guardMode: block`（与 `protocol.json` 同时间戳）的仓库，以及子目录 `cwd`、仓库外 `docs/plans/x.md`、规范化变体 `docs/./plans/a.md` / `docs/x/../plans/a.md`、指向 `docs/plans` 的目录符号链接/junction、与 >2MB 超大 stdin
- **WHEN** 分别调用 `hooks/pre-tool-guard.mjs`
- **THEN** 实时按 `block` 拦截仓库内全部冲突路径变体与 junction（含子目录 `cwd` 场景），对 >2MB stdin 在 `block` 模式显式 fail-closed（带清晰 stderr 说明）且 `warn` 模式退出 0，仓库外 `docs/plans/x.md` 放行不误拦

### Invariant: 审后有界热修绝不能绕过 Stage 1 规格一致性、8 语言测试守恒、RED 回执与护栏门禁，PreToolUse Hook 绝不能因陈旧缓存或路径变体在 `block` 模式下 fail-open
