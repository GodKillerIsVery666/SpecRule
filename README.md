# SpecRule

**简体中文** | [English](./README_en.md)

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](./LICENSE)
[![Node.js >= 20](https://img.shields.io/badge/Node.js-%3E%3D20-339933.svg)](https://nodejs.org)

> **一句话介绍**：SpecRule 是一套面向 AI 编程智能体的开源**规范驱动与工程纪律一体化框架**——它将 OpenSpec 的长期活规范与 Superpowers 的严格 TDD、根因调试、确定性验证取证和独立双阶段审查融合为单一零冲突工作流，原生支持 22 个国内外主流 AI 编程工具（英文命令执行 + 中文可读文档与对话流程自动提示）。

**规范驱动治理（[OpenSpec](https://github.com/Fission-AI/OpenSpec)）× 工程纪律执行（[Superpowers](https://github.com/obra/superpowers)）** —— 将两者深度融合为**单一、零冲突的开源 AI 工程框架**。

---

## 为什么需要 SpecRule？

单独使用 OpenSpec 或 Superpowers 都存在明显缺口，而把两者简单拼在一起又会导致**产物目录打架**（`docs/plans/` vs `openspec/changes/`）、**阶段重叠**、**验证与归档割裂**以及 **Token 翻倍**。

SpecRule 从底层重新统一了产物模型、技能工作流、跨平台 Hooks 与确定性 CLI 验证引擎：

| 维度 | 仅用 OpenSpec | 仅用 Superpowers | **SpecRule（一体化融合）** |
| :--- | :---: | :---: | :---: |
| **长期活规范（Living Specs）与存量增量变更（Delta Specs）** | 支持 | 不支持 | **原生支持**（`specrule/specs/` + 幂等合并 + `specrule diff` 彩显预览 + `specrule sync` 中途同步） |
| **苏格拉底式需求澄清 & 方案权衡（Brainstorm）** | 较弱 | 强 | **完整融合**（`specrule-explore`） |
| **2–5 分钟微任务拆解（带精确文件路径与验证命令）** | 较弱 | 强 | **完整融合**（`specrule-propose` → 单一 `tasks.md`） |
| **严格 TDD（红-绿-重构）与系统化根因调试** | 不支持 | 强 | **完整融合**（`specrule-tdd` / `specrule-debug`） |
| **确定性验证取证 + 独立两阶段审查（Spec 合规 + 代码质量）** | 仅 Spec 对照 | 靠 Prompt 自觉 | **自动化硬门禁**（`specrule verify` 内容树指纹取证 + `specrule review` 独立子 Agent 盲审记录） |
| **大小任务分级（告别小改动过度繁琐）** | 偏重 | 偏重 | **原生支持**（`full` 完整模式 / `quick` 轻量模式） |
| **原生中文文档 + 对话界面流程自动提示** | 部分 | 纯英文 | **双层语言协议**（英文命令与逻辑骨架 + 中文文档/计划 + `status --banner` 自动流程引导） |
| **装得方便、卸得干净** | 部分 | 手动清理 | **无损卸载**（`specrule uninstall` 仅剥离托管块，不伤原有规则与规范，可选 `--gitignore-adapters`） |

---

## 统一六阶段开发闭环

```text
1. 探索与头脑风暴 (/sr:explore)     → 查阅主规范与代码库，逐个澄清关键疑问，对比 2–3 套技术方案
2. 提案与微任务   (/sr:propose)     → 在 specrule/changes/<id>/ 生成单一事实源并运行 validate + diff
3. 环境隔离(可选) (worktree)        → 自动创建隔离 Git Worktree 并验证基线测试全绿
4. TDD 纪律执行   (/sr:execute)     → 按 2–5 分钟微任务严格执行 RED→GREEN→REFACTOR，遇错转系统化根因调试
5. 自动取证与审查 (specrule verify  → 确定性跑真实测试/构建命令记入 evidence.md，独立两阶段审查并记录结论
                   /sr:review)
6. 预览合并与归档 (specrule diff    → 彩色行级预览主规范变动，幂等/原子合并回 specrule/specs/，归档并安全收尾分支
                   specrule archive)
```

### 单一事实源目录结构（零冲突 + 运行时防冲突守卫）

```text
specrule/
├── config.yaml                  # 语言协议、默认模式（full|quick）、守卫档位、适配工具与验证命令
├── project.md                   # 项目共享架构上下文、编码规范与常用验证命令
├── specs/                       # 主规范库（Living Specs / 系统长期事实源）
│   └── <capability>/spec.md
└── changes/                     # 进行中的变更（配合 PreToolUse 守卫 + 归档事后审计阻止冲突目录）
    ├── <change-id>/
    │   ├── .specrule.yaml       # 变更元数据、工作模式、权威验证指纹与审查记录
    │   ├── proposal.md          # 背景动机、包含/不包含范围、影响面与验收标准
    │   ├── design.md            # 头脑风暴方案权衡与技术设计（full 模式）
    │   ├── specs/<cap>/spec.md  # Delta Specs：ADDED / MODIFIED / REMOVED / RENAMED（full 模式）
    │   ├── tasks.md             # 2–5 分钟可独立验证的 TDD 任务清单
    │   └── evidence.md          # 由 `specrule verify` 与 `specrule review` 自动记录的取证与审查日志
    └── archive/                 # 已归档变更（YYYY-MM-DD-<change-id>/）
```

完整端到端范例请直接查看 [`examples/add-jwt-refresh-zh/`](./examples/add-jwt-refresh-zh/) 与 [`examples/add-jwt-refresh-en/`](./examples/add-jwt-refresh-en/)。

---

## 全覆盖 22 个主流与国产 AI 编程工具

SpecRule 以开放标准 `.agents/skills/specrule-*/SKILL.md` 作为统一源，通过跨平台安全同步（原生兼容 Windows / macOS / Linux）与幂等托管块（`<!-- SPECRULE:START/END -->`，绝不覆盖用户原有规则），为三大梯队工具提供开箱即用适配：

### 第一梯队 — 优先旗舰支持（御三家）
- **Claude Code**（`claude`）：`.claude/skills/`（含子 Agent 模板 `references/`）、`/sr:*` 斜杠命令（`.claude/commands/sr/`）、跨平台 `SessionStart` + `PreToolUse` 钩子（`.claude/hooks/` + 自动无损合并 `.claude/settings.json`）、`CLAUDE.md`，并内置原生 `.claude-plugin/plugin.json` 与 `marketplace.json`
- **OpenAI Codex CLI**（`codex`）：原生 `.agents/skills/` + `AGENTS.md`
- **Antigravity**（`antigravity`）：`.agents/skills/` + 原生 `.agents/plugins/specrule/`（`plugin.json`、精确 schema `hooks.json`、`rules/AGENTS.md`）+ `AGENTS.md`

### 第二梯队 — 国际主流工具
- **OpenCode**（`opencode`）、**Devin**（`devin`，精简控制满足 16 KiB `AGENTS.md` 上下文限制）、**GitHub Copilot**（`copilot`）、**Cursor**（`cursor`，原生 `.cursor/rules/specrule.mdc` + `.cursor/commands/`）、**Windsurf**（`windsurf`，规则 + workflows）、**Gemini CLI**（`gemini`）、**Cline**（`cline`）、**Roo Code**（`roo`）、**Amp**（`amp`）

### 第三梯队 — ZCode 与国产智能体全覆盖
- **ZCode / 智谱 Z.ai**（`zcode`）、**Trae / 字节跳动**（`trae`，技能 + 命令 + 规则）、**Qoder / 阿里**（`qoder`，技能 + 命令 + 规则）、**CodeBuddy / 腾讯**（`codebuddy`）、**Qwen Code / 通义千问**（`qwen`）、**Kimi Code CLI / 月之暗面**（`kimi`）、**通义灵码**（`lingma`）、**百度文心快码 Comate**（`comate`）、**心流 iFlow CLI**（`iflow`），以及 **通用开放标准**（`universal`）

---

## 如何在兼容中文的同时保证顶级指令质量？

SpecRule 采用 **双层语言协议（English Commands & Logic Core + User-Language Docs & Chat）**：
1. **英文命令与逻辑骨架**：所有 CLI / 斜杠命令（`/sr:*`、`specrule ...`）以及 10 个核心 `SKILL.md` 的工程铁律（`IRON LAW`、`HARD GATE`、`RED → GREEN → REFACTOR`、反偷懒清单）使用高密度、无歧义的英文指令编写，确保 Claude / GPT / Gemini / DeepSeek / Qwen / GLM / Kimi 等所有主流代码模型发挥最高指令遵循率。
2. **中文文档与对话流程自动引导**：在 `specrule/config.yaml` 中设置 `language: zh-CN`（或 `en` / `auto`），Agent 全程使用**简体中文**与你沟通、编写 `proposal.md`、`design.md`、`specs/`、`tasks.md` 与审查报告，并在每个阶段结束时自动输出 `specrule status <id> --banner` 3 行流程进度与下一步提示；同时解析器同时兼容中英文规范标题（`### Requirement:` / `### 需求:`、`#### Scenario:` / `#### 场景:`）。

---

## 快速上手

> 环境要求：**Node.js >= 20.0.0**（无需依赖 npm 官方源，直接通过 GitHub Release 或 GitHub 仓库即可一键安装运行）。

```bash
# 方式 1（推荐，免编译秒装）：直接安装最新 GitHub Release 预构建包
npm install -g https://github.com/GodKillerIsVery666/SpecRule/releases/latest/download/specrule.tgz

# 方式 2（零安装一键体验 / 直接从 GitHub 仓库安装，自动触发 prepare 编译）
npx github:GodKillerIsVery666/SpecRule init
# 或全局安装：
npm install -g github:GodKillerIsVery666/SpecRule

# 一键初始化：御三家 + ZCode + Trae + 全程中文输出（并自动将镜像适配器写入 .gitignore）
specrule init --yes --tools flagship,zcode,trae --lang zh-CN --gitignore-adapters

# 一键初始化：御三家 + 全部国产智能体预设
specrule init --yes --tools flagship,china --lang zh-CN

# 或一键适配全部 22 个工具
specrule init --yes --tools all --lang zh-CN
```

### 常用 CLI 命令（支持简写 `sr`）

| 命令 | 说明 |
| :--- | :--- |
| `specrule init [--gitignore-adapters]` | 初始化 `specrule/`、自动探测验证命令并同步工具（可选将镜像适配器写入 `.gitignore`） |
| `specrule update [--gitignore-adapters]` | 安全刷新技能、`references/` 模板、清理孤儿 `specrule-*` 目录、钩子与托管规则块 |
| `specrule uninstall [--purge-specs]` | 无损清理 SpecRule 适配器与托管块（默认保留用户规则与 `specrule/` 规范） |
| `specrule new <id> [--mode full\|quick]` | 创建新变更骨架（`quick` 生成 `.specrule.yaml` + 10 行微 `spec.md`；`full` 默认 `design.md` 可选，自动置顶注入历史不变量） |
| `specrule context [paths...] [--json]` | 活规范雷达：按路径/目录/符号检索关联活规范不变量、绑定契约测试与近期决策（`<=80` 行） |
| `specrule mode <id> full` | 将活跃中的 `quick` 变更单向升级为 `full` 模式（补齐提案、任务与 Delta Spec 骨架） |
| `specrule list [--archived\|--specs\|--json]` | 查看进行中变更、已归档变更与主规范库 |
| `specrule status [id] [--banner] [--json]` | 查看 6 阶段进度条、产物/取证/审查状态（`new`/`verify`/`review`/`archive` 已自动内联 3 行提示条） |
| `specrule phase [id] [--brief] [--json]` | 输出针对当前阶段的精简单屏阶段卡（`<=12` 行：并行读取清单、阶段铁律与下一步命令） |
| `specrule validate [id] [--all] [--strict]` | O(N) 确定性校验 Delta Specs、负向/边界场景、扩展产物、跨变更冲突与竞争目录 |
| `specrule verify <id> [--red] [--close --notes "..."] [--refresh-review] [--trust]` | 机械验签 TDD `--red`→GREEN 回执、`[S1]` 场景追溯、Diff-to-Test 透视、活规范契约防缩水、`quick` 三门一键闭环与 `.review-brief.md` 生成 |
| `specrule probe <id> [--promote] [--cmd "..."]` | 高危 `strict` 档独立黑盒对抗探针执行器（禁导 `tests/`、反空探针、防篡改回执、`--promote` 晋升进 `tests/`） |
| `specrule review <id> [--plan] [--brief] [--defer <item>] --stage1 ... --stage2 ...` | 风险分档审查（`standard` 本会话 `SECOND-PASS`；`strict` 硬门禁核验 `specrule probe` 回执 `PROBE_EVIDENCE_REQUIRED`） |
| `specrule diff <id> [--json]` | 彩色行级 Unified Diff 预览 Delta Spec 归档合并后的主规范变化 |
| `specrule sync <id> [--dry-run]` | 幂等地将稳定 Delta Specs 中途同步到主规范库并更新 `spec-index.json`（保留活跃变更） |
| `specrule archive <id> [--dry-run] [--skip-specs]` | 原子合并主规范、更新 `spec-index.json`、清理 `.probes/`、静默全库 `validate --all` 并归档 |
| `specrule view [--html [file]] [--json]` | 渲染终端全局看板，或导出零依赖离线单文件 HTML 工程总览报表 |
| `specrule doctor [--json]` | 诊断 Node/Git 环境、SHA-256 技能内容一致性、孤儿目录、跨变更冲突与竞争目录 |
| `specrule tools [--json]` | 查看全部 22 个支持工具清单（含 `已实测`/`社区适配` 成熟度、检测与配置状态） |
| `specrule migrate-openspec [--dry-run]` | 无损将已有 `openspec/` 仓库平滑迁移至 `specrule/`（保留原目录） |

---

## 原生插件安装

本仓库根目录自带开箱即用的原生插件清单：
- **Claude Code**：`.claude-plugin/plugin.json` + `.claude-plugin/marketplace.json` + `skills/` + `hooks/hooks.json`
- **Antigravity**：`plugin.json` + `skills/` + `hooks.json` + `rules/AGENTS.md`

---

## 致谢与开源协议

由 [GodKillerIsVery666](https://github.com/GodKillerIsVery666) 发起并维护。架构灵感源自 [Fission-AI/OpenSpec](https://github.com/Fission-AI/OpenSpec)（MIT）与 [obra/superpowers](https://github.com/obra/superpowers)（MIT），详见 [NOTICE](./NOTICE)。

本项目采用 [MIT License](./LICENSE) 开源。
