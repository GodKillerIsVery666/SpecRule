# Delta Spec: tool-adapters

## ADDED Requirements

### Requirement: Qoder、DSH 与 ZCode 三端 Level-2 真机取证晋升与 v0.11.0 发版同步
在 `docs/verification/adapter-verification-v090.md` 完整记录 **Qoder `0.6.11`**、**DeepSeek Harness (DSH) `0.3.0-rc.4`** 与 **ZCode `4.2.1`** 三端真实 GUI 会话 Level-2 实测闭环证据（含 `--verify` SHA-256 全量完好、受保护用户规则字节级未改、`zeroIntrusionHooksClean: true`、真实 `strong` RED 凭证与归档闭环）后，MUST 将 `src/adapters/registry.ts` 中 `dsh`、`zcode`、`qoder` 晋升为 `maturity: 'verified'`（全库 **9 个 `verified` 核心适配器 + 15 个 `community` 实验性适配器**，其余未获 Level-2 实证客户端如 `cursor`/`windsurf`/`copilot`/`lingma` 严禁虚标），并同步全仓 `0.11.0` 版本元数据、安全支持线（`0.11.x`）与双语文档。

#### Scenario [S1]: 三端晋升为 verified（9 verified + 15 community）且未实测客户端严守 community
- **WHEN** 校验 `src/adapters/registry.ts` 与 `specrule tools --json` 中全部 24 个适配器的 `maturity` 与 `experimental` 字段
- **THEN** 恰好 9 个 `verified`（`claude`、`codex`、`antigravity`、`gemini`、`dsh`、`zcode`、`trae`、`qoder`、`universal`，`experimental: false`）与 15 个 `community`（`experimental: true`，含 `cursor`、`windsurf`、`copilot`、`lingma`）

#### Scenario [S2]: 三端 Level-2 实证日志完整落盘且 0.11.0 全仓版本锁与 9/15 双语文档一致
- **WHEN** 校验 `docs/verification/adapter-verification-v090.md`、`package.json`、`.claude-plugin/{plugin,marketplace}.json`、`.zcode-plugin/plugin.json`、`.qoder-plugin/plugin.json`、`SECURITY.md`、`CHANGELOG.md`、`ARCHITECTURE.md`、`README.md` 与 `README_en.md`
- **THEN** 全部版本号严格锁死为 `0.11.0`、`SECURITY.md` 支持线更新为 `0.11.x`、`CHANGELOG.md` 含 `## [0.11.0]`、证据日志完整记录 Qoder/DSH/ZCode 三端 `quota-overdraft-guard` Level-2 `strong` RED 实证，且中英文文档与架构文档一致反映 `9 verified + 15 community`

## Invariants

### Invariant: 诚实成熟度红线（仅凭真机 Level-2 证据晋升）
严禁将任何未取得真机 Level-2 `--verify` 实证的适配器标为 `verified`；全部根插件清单版本必须与 `package.json` 严格锁死，并遵循永久 `0.n.x` 演进路线（不引入 `1.0` 承诺）。
