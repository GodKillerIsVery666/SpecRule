# 变更提案：v0.6.4 跨进程并发锁、受控契约迁移、精准归属与只读护栏加固

- **变更 ID**: `harden-v064-locks-migrations-guardrails` | **模式**: `full`

## 目标与范围（Why & Scope）
- **In Scope**: 补齐 `sim-suite-v064-probe` 实证暴露的 5 项核心短板：① `atomic-fs.ts`/`trust.ts` 跨进程文件锁与 Windows `EPERM`/`EBUSY` 重试；② Delta-Spec 原生受控契约迁移/退役协议（`specrule-migrate-contract`/`specrule-retire-contract`）与索引自洁；③ `scanScenarioTraceability` & `updateSpecIndex` 变更优先集精准归属与 `Invariant` 保序 NFKC 去重；④ 只读 Store/活规范机械护栏 `specrule-forbid`（防 ReDoS/防篡改）；⑤ Autopilot 暂停先落盘指引与 Python 无 `pytest` 环境 `unittest.TestCase` 探针直指。
- **Out of Scope**: 不引入外部原生/WASM 依赖、不新增多对多契约拆分或自定义规则 DSL。

## 设计与关键决策（Design）
- 锁采用 `openSync('wx')` + `{ pid, createdAt, token }` + 原子改名复核回收陈旧锁，超时 `TRUST_LOCK_TIMEOUT` 硬失败；契约迁移指令仅对含 `MODIFIED`/`REMOVED Requirements` 的活跃变更增量规范生效，纯 `ADDED` 一律无效；`specrule-forbid` 仅从基线只读 Store/活规范读取并扫描生产代码新增 diff 块；全链路保持既有 152 项单测与所有 SDD×TDD 门禁 100% 兼容。
