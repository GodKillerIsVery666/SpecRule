# Delta Spec: spec-engine

## MODIFIED Requirements

### Requirement: 盲探针变更级路径提示与仓根 `.probes/` 隔离巡检（LEAD-6 / H-7）
`probeFileHint(lang, changeId?)` 在传入 `changeId` 时 MUST 返回完整路径 `specrule/changes/<changeId>/.probes/<file>`；当变更 `.probes/` 为空但仓库根目录存在 `.probes/` 时 `staticAuditProbeFiles` MUST 给出精准目录错位提示；`doctor` MUST 对仓根残留 `.probes/` 发出只读 `warn` 告警（绝不自动删除）；`isProductionSourcePath` MUST 仅通过 `specrule/` 排除规范目录 `specrule/changes/<id>/.probes/*`，严禁对 `specrule/` 之外的任意游离 `.probes/`（如仓根 `.probes/__sr_probe_evil.rs`、`app/.probes/__sr_probe_evil.py`、`src/.probes/*`）豁免生产审计与 `specrule-forbid` 护栏（已由测试路径规则纳管的 `.test.*`/`.spec.*` 除外）。

#### Scenario [S1]: 仓根与子目录游离 `.probes/` 非测试源码绝不绕过生产审计与 `specrule-forbid`，仅规范 `specrule/changes/<id>/.probes/*` 豁免
- **GIVEN** 仓根 `.probes/__sr_probe_evil.rs`、`app/.probes/__sr_probe_evil.py`、`packages/app/.probes/__sr_probe_evil.rs` 与规范 `specrule/changes/chg-1/.probes/__sr_probe_adversarial.rs`
- **WHEN** 调用 `isProductionSourcePath`、`computeReviewPlan` 与 `checkForbidGuardrails`
- **THEN** 所有 `specrule/` 之外的非测试 `.probes/*` 文件均返回 `isProductionSourcePath === true`，触发 `STRICT` 升级与 `specrule-forbid` 拦截；仅 `specrule/changes/<id>/.probes/*` 返回 `false`

#### Scenario [S2]: 完整路径提示、错位诊断与 `doctor` 仓根 `.probes/` 告警持续生效
- **GIVEN** 仓库根目录误建 `.probes/__sr_probe_stray.rs` 且变更目录 `.probes/` 为空
- **WHEN** 调用 `probeFileHint('rust', 'chg-1')`、`staticAuditProbeFiles` 与 `specrule doctor`
- **THEN** `probeFileHint` 含 `specrule/changes/chg-1/.probes/`，`staticAuditProbeFiles` 报错明确提示移出仓根 `.probes/`，`doctor` 报出 `warn`

## REMOVED Requirements

### Requirement: Reserved-Only `.probes/` Non-Production Filtering
Superseded by zero-exemption stray `.probes/` production auditing in `盲探针变更级路径提示与仓根 \`.probes/\` 隔离巡检（LEAD-6 / H-7）`.

### Requirement: Single-Source Anchored Stray `.probes/` Production Guard
Superseded by zero-exemption stray `.probes/` production auditing in `盲探针变更级路径提示与仓根 \`.probes/\` 隔离巡检（LEAD-6 / H-7）`.

## Invariants
- 除规范目录 `specrule/changes/<id>/.probes/` 外，严禁因 `.probes/` 目录名豁免任何非测试源码文件的生产审计、`STRICT` 风险分档与 `specrule-forbid` 护栏扫描。
