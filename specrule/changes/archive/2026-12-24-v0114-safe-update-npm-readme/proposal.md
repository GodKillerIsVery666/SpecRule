# 变更提案：v0114-safe-update-npm-readme

## 目标与范围
落实四模型战略圆桌 `v88` 第一波（`v0.11.4`）共识，夯实非破坏性更新信任底座并收口 npm 正式分发闭环：
1. 升级 `specrule update` 新增 `--dry-run`（严格零写入预演）、`--force`（显式强制覆写）与 `--json`，并在 `specrule/protocol.json` 中记录 CRLF 归一化的 `managedSkillHashes` 基线：默认遇用户手工微调的 `SKILL.md` 或 `references/` 自定义/修改文件时 fail-closed 跳过保护（绝不静默覆盖或 `rmSync` 裁剪），未手改的旧版托管技能平滑升级；
2. 清除 6 份 `skills/*/SKILL.md` 标题中的陈旧版本号漂移，并在 `specrule-explore` / `specrule-worktree` 中精简融入“先查活规范与代码再提问、小改单消息直批、删脏 worktree 前确认”低摩擦纪律；
3. 将 `README.md` 与 `README_en.md` 主安装位切换为 `npx specrule init` / `npm install -g specrule`、顶部挂载 npm 版本徽章，并在 `tests/docs-consistency.test.ts` 锁死，同步 `0.11.4` 全仓版本元数据。
