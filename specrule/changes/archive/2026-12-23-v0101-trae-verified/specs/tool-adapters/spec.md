# 增量规格：tool-adapters

## ADDED Requirements

### Requirement: `trae` GUI IDE 适配器 Level-2 真机取证与 `verified` 晋升
- 在 `docs/verification/adapter-verification-v090.md` 完整记录 `Trae CN 3.4.18`（`win32-x64`，SpecRule `v0.10.0` `53bcbd0`）Level-1 与 Level-2 真机实测证据（含 `--verify` 23/23 文件 SHA-256 完好、`.trae/rules/user-custom.md` 字节级未改、真实 GUI 会话自动加载 `.trae/rules/specrule.md` 与 `.trae/skills/*` 完成 `quota-overdraw-redgreen` 强 RED 凭证录制与归档）后，将 `src/adapters/registry.ts` 中 `trae` 升级为 `maturity: 'verified'`。
- 全库 24 个适配器必须精确呈现 **6 个 `verified` 核心适配器**（`claude`、`codex`、`antigravity`、`gemini`、`trae`、`universal`）+ **18 个 `community` 实验性适配器**（`cursor`、`windsurf`、`dsh` 等在未取得 Level-2 实机证据前严禁虚标升级）。
- 发版元数据按 `0.10.x` 小版本迭代同步至 `0.10.1`（`package.json`、`.claude-plugin/plugin.json`、`.claude-plugin/marketplace.json`、`CHANGELOG.md`），文档与 `specrule tools --json` 保持完全一致。

#### Scenario: [S1] `trae` 晋升为 `verified` 且未取证 GUI 适配器保持 `community`
- GIVEN `src/adapters/registry.ts` 与 `specrule tools --json`
- WHEN 核查 24 个适配器的 `maturity` 与 `experimental` 字段
- THEN `trae` 为 `maturity: 'verified'`（`experimental: false`），全库共 6 个 `verified` + 18 个 `community`，且 `cursor`/`windsurf`/`dsh` 仍严格保持 `community`

#### Scenario: [S2] Level-2 真机证据、文档计数与 `v0.10.1` 版本元数据一致锁定
- GIVEN `docs/verification/adapter-verification-v090.md`、`README.md`、`README_en.md`、`ARCHITECTURE.md`、`CHANGELOG.md`、`package.json` 与 `.claude-plugin/*.json`
- WHEN 核验 Level-2 实机取证记录、6/18 适配器计数与 `0.10.1` 版本锁
- THEN 全部版本号为 `0.10.1`，证据日志含 `Trae CN 3.4.18` Level-2 完整取证（`quota-overdraw-redgreen` / `strong` RED / `23/23` SHA-256），且中英文 README 与 ARCHITECTURE 均准确反映 `6 verified + 18 community`
