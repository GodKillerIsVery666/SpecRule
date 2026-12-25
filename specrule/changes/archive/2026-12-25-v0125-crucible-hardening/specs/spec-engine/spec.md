# Delta Specification: spec-engine

## ADDED Requirements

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

### Invariant: Delta 护栏合并 MUST 复用 `spec-guardrails-parser.ts` 且 fail-closed 绝不静默削弱或丢弃既有护栏，备份迁移绝不向仓库内写入 `.backup/` 或引入符号链接逃逸。
