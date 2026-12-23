# 变更提案：v0110-adapters-promotion-and-release

## 目标与范围
基于本机真实客户端完成的三端 60 秒 Level-2 沙箱端到端取证（Qoder `0.6.11`、DeepSeek Harness / DSH `0.3.0-rc.4`、ZCode `4.2.1` 全部 `--verify` 过关且记录真实 `STRONG` RED 闭环）：
1. 在 `docs/verification/adapter-verification-v090.md` 完整记录三端脱敏真机实证（含 SHA-256 托管文件完好、用户自定义规则字节级未改、零钩子入侵、强 RED 指纹与 `npm test` 实测通过）；
2. 将 `src/adapters/registry.ts` 中 `dsh`、`zcode`、`qoder` 晋升为 `maturity: 'verified'`（全库 `9 verified core + 15 experimental community`），未取证客户端严格保持 `community`；
3. 同步全仓 `0.11.0` 发布元数据（`package.json`、`.claude-plugin/{plugin,marketplace}.json`、`.zcode-plugin/plugin.json`、`.qoder-plugin/plugin.json`、`SECURITY.md`、`README.md`、`README_en.md`、`ARCHITECTURE.md`、`CHANGELOG.md`）。
