# 变更提案：按当前智能体环境精准探测并按需生成适配器目录

## 目标
移除 `specrule init` 硬编码强塞御三家（`claude,codex,antigravity`）和无条件生成 `.agents/skills/` 的行为，改为自动探测当前运行中的 AI 智能体环境与工作区已有工具目录，仅生成实际所需的那 1 套（或已检测到的）适配器文件，大幅降低仓库文件视觉冲击。

## 非目标
- 不移除对任何一款既有 24 工具的支持；显式传入 `--tools`（含 `flagship`/`china`/`all`）的行为完全不变。

## 验收标准
- 在模拟 Claude Code / Antigravity / Cursor / DSH 运行环境或对应目录中执行 `specrule init --yes`（不传 `--tools`），仅生成当前环境的适配器，绝不夹带无关厂商目录；
- 全新空白目录在普通终端运行 `specrule init --yes` 时仅生成轻量 `universal`（`AGENTS.md` + `.agents/skills`）；
- 单选自带专属技能目录的工具（如仅 `claude`、仅 `cursor`、仅 `dsh`）时不再冗余生成 `.agents/skills/`，且 `specrule doctor` 健康无误报。
