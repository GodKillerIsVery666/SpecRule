# 提案：v0101-trae-verified

- **目标**：依据本机 `Trae CN 3.4.18` 真实 GUI IDE Level-2 实机沙盒取证（`--verify` 退出 0、23/23 `.trae/` 文件 SHA-256 完整、受保护用户规则 `.trae/rules/user-custom.md` 未改、`doctor` 退出 0、零命令自然对话完成 `full` 变更 `quota-overdraw-redgreen` 强 RED 凭证录制与 `specrule finish` 归档同步活规范），正式将 `trae` 适配器由 `community` 晋升为 `verified`（首个转正的 GUI IDE 适配器；全库 6 核心 + 18 社区），并按 `0.10.x` 小版本策略发布 `v0.10.1`。
- **范围**：更新 `src/adapters/registry.ts`、登记 Level-2 实机取证日志至 `docs/verification/adapter-verification-v090.md`、同步 `package.json` / `.claude-plugin/*.json` / `CHANGELOG.md` / `ARCHITECTURE.md` / `README*.md`（6 核心 + 18 社区）与相关测试断言。
- **风险与约束**：严格保留 `cursor`、`windsurf`、`dsh` 等尚未完成 Level-2 真机取证的适配器为 `community`，绝不破坏 `--local` 隐身模式不变量。
