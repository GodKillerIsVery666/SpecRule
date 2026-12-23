# 变更提案：v0111-docs-lock-and-release-wait

## 目标与范围
落实四模型圆桌 `v85` 共识，发布极精简 `v0.11.1` 补丁：
1. 修复 `README.md` 与 `README_en.md` 子命令数滞后（`23 -> 25`）及测试套件数（`58+ -> 79`），并在 `tests/docs-consistency.test.ts` 中按 `src/cli.ts` 动态锁死双语 README 与 `ARCHITECTURE.md`；
2. 加固 `.github/workflows/release.yml` 的 `wait-for-ci`：遇 CI run `failure` 时追加查询 `/runs/{id}/jobs?per_page=100`，仅在存在真实 `success` job 且非绿 job 全部为未启动平台队列取消（`cancelled && !runner_name && steps.length === 0`）时放行进入 Release 自身 3-OS 验证门禁，真实失败/中途取消/空结果仍严格 fail-closed，并修复 `curl || echo "000"` 拼接脏码；
3. 同步全仓版本元数据至 `0.11.1` 并记录 `CHANGELOG.md`。
