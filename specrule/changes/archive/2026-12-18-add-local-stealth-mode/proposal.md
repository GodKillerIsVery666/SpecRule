# 变更提案：新增个人本地隐身模式（`--local`）

## 目标
为 `specrule init` / `specrule update` 提供可选的 `--local` 个人本地隐身模式，将所有生成的 SpecRule 目录与适配器规则写入 Git 本地私有的 `.git/info/exclude`，并严格保护已被 Git 跟踪的仓库文件（含 `.gitignore`、`AGENTS.md`、`CLAUDE.md`、`.claude/settings.json`），实现「个人独享完整 SDD×TDD 护栏、团队仓库 `git status` 零脏文件」。

## 非目标
- 不改变默认团队共享模式（`localOnly: false`）的任何行为；不修改业务源码或测试框架。

## 验收标准
- 在干净 Git 仓库执行 `specrule init --local --yes`，`git status --porcelain` 为空且 `.gitignore` 未被修改；
- 当仓库中已提交 `AGENTS.md` / `CLAUDE.md` / `.claude/settings.json` 时，`--local` 绝不改脏已跟踪文件（Claude 自动落盘至 `CLAUDE.local.md` 与 `.claude/settings.local.json`）；
- `specrule doctor` 在 `--local` 模式下健康无误报，`specrule uninstall --purge-specs` 无损清理本地块与文件。
