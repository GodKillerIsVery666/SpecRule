## ADDED Requirements

### Requirement: Grouped Core CLI Help, Anti-Anchoring Skill Guidance, Automated Changelog Release Notes, and Honest Support Matrix
`specrule --help` SHALL visually highlight the 5 core daily commands (`init`, `new`, `verify`, `finish`, `doctor`) separately from advanced/maintenance commands while retaining 100% backward compatibility for all 22 subcommands. Bundled skills SHALL explicitly state that `[S1]`/`[S2]` is only a minimum floor rather than a 2-scenario ceiling. `CHANGELOG.md` SHALL document all releases through `v0.5.9`, `.github/workflows/release.yml` SHALL automatically extract matching release notes from `CHANGELOG.md`, and `README.md` / `README_en.md` SHALL publish honest language and adapter verification matrices.

#### Scenario [L6]: `specrule --help` 分组展示 5 核心日常命令，且技能模板解除最小两场景锚定
- **GIVEN** 编译后的 SpecRule CLI 与内置技能模板
- **WHEN** 执行 `specrule --help` 并检查 `skills/specrule-using/SKILL.md` 与 `skills/specrule-propose/SKILL.md`
- **THEN** `--help` 输出包含核心 5 命令分组（`init`/`new`/`verify`/`finish`/`doctor`）及完整 22 个兼容子命令，技能文案明确强调按真实行为充分拆解场景与边界断言、禁止仅为满足 2 场景而缩减覆盖面

#### Scenario [L7]: `CHANGELOG.md` 补全 `v0.5.2`–`v0.5.9` 全部版本说明，且提取脚本可准确截取任意版本正文供 Release 使用
- **GIVEN** 更新后的 `CHANGELOG.md` 与版本提取工具函数/脚本
- **WHEN** 按版本号提取 `0.5.8` 与 `0.5.9` 更新说明（以及请求不存在版本 `9.9.9` 的负向边界）
- **THEN** 有效版本返回对应非空 Markdown 正文供 `.github/workflows/release.yml` 作为 GitHub Release body，不存在版本干净返回空结果不崩溃

#### Scenario [L8]: 中英文 README 如实披露语言支持分级矩阵、4 实测 / 20 社区适配器状态与最新 `--no-local` / 按需 `.agents/skills` 行为
- **GIVEN** 仓库根目录的 `README.md` 与 `README_en.md`
- **WHEN** 检查两份文档的核心能力与支持矩阵章节
- **THEN** 均包含 8 语言 + 全语言 `@spec Sn` 支持矩阵、4 个实测主力与 20 个社区适配器诚实分级以及 `--no-local` 说明

### Invariant: 所有既有 22 个 CLI 子命令签名、退出码与适配器安装行为保持 100% 向后兼容；文档与发布说明必须与仓库实际实现严格一致、禁止夸大未实测能力。
