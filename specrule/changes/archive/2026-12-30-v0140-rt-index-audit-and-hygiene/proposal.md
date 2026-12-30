# 变更提案：四模型圆桌 Wave 1（索引同源一致、基线审计补齐与门禁卫生根治）

- **变更 ID**: `v0140-rt-index-audit-and-hygiene` | **模式**: `full`

## 目标与范围（Why & Scope）
- **In Scope**: 根治四模型超长程实战复盘圆桌一致拍板的 Wave 1 引擎缺陷：① 统一 `store-sync`/`doctor-spec-index`/`spec-split`/`buildEffectiveEntries` 的 `keywords`、`guardrailScopes` 与 32 条 `aliases` 同源计算，归档失败回滚同步恢复 `spec-index.json`；② `computeDiffToTestAudit` 接入 `resolveVerifiedBaselineDiffRange` + `resolveMergedCommitDirectGaps` 并移除空 delta 全仓负向断言回退；③ 完整路径 `probeFileHint(lang, changeId)`、仓根 `.probes/` 错位提示与 `doctor` 巡检告警；④ `full --no-tasks` 空脚手架阶段卡修正与 `phase-brief` 永不截断 `Next:`；⑤ 收紧 Failure-Class 噪声正则、纯样式 `.css` 仅免计 `sizeFloor` LOC（严格保留 `.html`/`.js` 审计与护栏）及 Delta 模板不变量防重复提示。
- **Out of Scope**: 不在 `delta-merger` 做模糊删除不变量；不将 `.html`/`.js` 移出生产/安全扫描；Wave 2 多模块探针与 Cargo 清理另单实施。

## 设计与关键决策（Design）
- 在 `src/core/spec-index/store-sync.ts` 抽出 `computeCanonicalKeywords` / `extractCompiledGuardrailScopes` / `boundAliases` 共享原语，四处读写与校验强一致；`computeDiffToTestAudit` 向后兼容保留旧 `MergedCommitRecord[]` 签名并新增基线选项对象。
