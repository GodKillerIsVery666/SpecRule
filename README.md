# SpecRule

**简体中文** | [English](./README_en.md)

[![npm version](https://img.shields.io/npm/v/specrule.svg)](https://www.npmjs.com/package/specrule)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](./LICENSE)
[![Node.js >= 20](https://img.shields.io/badge/Node.js-%3E%3D20-339933.svg)](https://nodejs.org)

> **一句话介绍**：SpecRule 是一套面向 AI 编程智能体的开源 **SDD + TDD 一体化工程规范引擎**——通过可执行活规范、可机检 TDD 红绿凭证、场景到测试追溯、风险分档审查与高危盲探针，确保 AI 写代码“做得对、做得好”，原生支持 24 个国内外主流 AI 编程工具（零命令自然对话 + 全表面单语言一致输出）。
>
> **零命令体验**：日常开发直接用自然语言与 AI 对话即可，无需记忆后台 26 个子命令（核心闭环仅 5 个命令：`init` / `new` / `verify` / `finish` / `status`）。

**SDD（规范驱动开发）× TDD（测试驱动开发）** —— 以确定性 CLI 门禁驱动 AI 编程的高质量交付闭环。

---

## 为什么需要 SpecRule？

在 AI 编程（Vibe Coding）中，只靠口语 Prompt 或纯文本规范很容易出现**需求歧义直接开猜、只测正常路径漏掉异常边界、多会话演进漂移破坏历史契约、写了大量水测试却抓不住真实 Bug** 等问题。

SpecRule 将 **SDD（Spec-Driven Development）** 与 **TDD（Test-Driven Development）** 深度融合为一套可机械校验的因果闭环：

| 维度 | 直接裸跑 / 纯 Prompt | 仅写静态文档 / 规则文件 | **SpecRule（SDD × TDD 机械闭环）** |
| :--- | :---: | :---: | :--- |
| **可执行活规范（Living Specs）与增量演进** | 无，跨会话易遗忘 | 易过时、与代码脱节 | **`specrule/specs/` + `spec-index.json`**：增量合并 + 绑定契约测试防缩水（`CONTRACT_TEST_SHRINK`）+ 4 处自动注入历史 `Invariant` |
| **模糊需求澄清与负向边界枚举** | 倾向静默猜测、只测主路径 | 靠模型自觉 | **显式 `[S1]` 正向 + `[S2]` 负向/边界场景** + `Invariant` 校验，未映射直接阻断 |
| **可机检 TDD（RED → GREEN 守恒）** | 先写实现后补水测试 | 仅口头要求先写测试 | **`verify --red`** 录制断言失败凭证与生产代码指纹，GREEN 阶段机械验证生产代码真实变更且未删弱既有断言 |
| **大小任务按风险分层（告别过度流程税）** | 无护栏 | 一刀切重流程 | **`quick`**（10 行微规格 + 零 `--red` + `specrule finish` 一步归档）/ **`standard`**（`finish` 零告警直通）/ **`strict`**（真高危硬门禁） |
| **高危域独立对抗审查（防自写自证）** | 同上下文自查盲区 | 靠 Prompt 角色扮演 | **CLI 一等公民 `specrule probe <id>`**：隔离盲探针（禁导 `tests/`、物理上限、防篡改回执、`--promote` 晋升回归测试） |
| **并发 Worktree 写集隔离与多仓共享规范** | 多智能体并发改文件易冲突，跨仓规范靠口传 | 无并发隔离或跨仓共享 | **`specrule worktree` + `--touch` / `[files:]`** 静态写集防撞与安全合并 + 按需加载 **`subagent-playbook.md`** 编排剧本（1–2 文件零税直通）+ **`stores:`** 多仓只读共享规范缓存与 `Invariant` 自动注入 |
| **原生中文文档 + 对话界面流程自动提示** | 无结构化流程 | 多为纯英文 | **双层语言协议**（英文命令与逻辑骨架 + 中文文档/计划 + 内联 3 行流程提示条） |
| **装得方便、卸得干净** | — | 手动清理 | **按需生成 + `--local` 零痕迹隐身 + 无损卸载**（按当前智能体环境生成单套目录，`.agents/skills/` 按需同步；支持 `--local`/`--no-local` 与 `--gitignore-adapters`/`--no-gitignore-adapters`） |

---

## SDD × TDD 核心闭环

```text
1. 探索澄清与定边界 (/sr:explore)    → 查阅自动注入的活规范 Invariant，澄清关键歧义，确定 quick / full 模式
2. 增量规范建模     (specrule new)   → quick 写 10 行微 spec.md；full 写极简 proposal(≤15行) + Delta Spec([S1]/[S2]/Invariant)
3. 机械验签 TDD     (verify --red)   → full 先写带 [S1]/[S2] 标签的失败测试并录 RED 回执 → 实现且不削弱 RED 断言
4. 一键验审归档     (specrule finish)→ light/standard 零告警一步完成校验+测试+场景追溯+契约守卫+归档
5. 高危盲探针       (specrule probe) → strict 安全/并发/资金域自动停在探针门，独立盲审写隔离对抗探针拿 CLI 硬回执
6. 活规范演进       (specrule archive)→ 幂等合并回 specrule/specs/，绑定 contractTests 基线，供未来会话自动注入
```

### 单一事实源目录结构（零冲突 + 运行时防冲突守卫）

```text
specrule/
├── config.yaml                  # 语言协议、默认模式（full|quick）、守卫档位、适配工具与验证命令
├── project.md                   # 项目共享架构上下文、编码规范与常用验证命令
├── local-rules.md               # 可选私有工作约定（建议加入 .git/info/exclude），跨压缩置顶注入
├── spec-index.json              # 活规范索引：关联路径、Invariant 不变量、contractTests 基线与近期决策
├── specs/                       # 主规范库（Living Specs / 系统长期事实源）
│   └── <capability>/spec.md
└── changes/                     # 进行中的变更（配合 PreToolUse 守卫 + 归档审计阻止冲突目录）
    ├── <change-id>/
    │   ├── .specrule.yaml       # 变更元数据、工作模式、验证指纹、RED 摘要、探针回执与审查记录
    │   ├── spec.md              # 10 行微规格（quick 模式）
    │   ├── proposal.md          # 精简背景目标与范围（full 模式，≤15 行）
    │   ├── specs/<cap>/spec.md  # Delta Specs：ADDED / MODIFIED / REMOVED / RENAMED + [S1]/[S2] + Invariant
    │   ├── tasks.md / design.md # 可选（按需使用）
    │   ├── .red-receipt.json    # 可机检 TDD RED 断言快照与生产代码指纹
    │   ├── .review-brief.md     # `verify`/`finish` 自动生成的精简审查包（含 Diff-to-Test 透视）
    │   └── evidence.md          # 确定性验证与审查取证日志
    ├── archive/                 # 已归档变更（YYYY-MM-DD-<change-id>/）
    └── abandoned/               # 已放弃/超时清理的历史变更（specrule abandon）
```

完整端到端范例请直接查看 [`examples/add-jwt-refresh-zh/`](./examples/add-jwt-refresh-zh/) 与 [`examples/add-jwt-refresh-en/`](./examples/add-jwt-refresh-en/)。

---

## 10 个真机实测主力工具 + 14 个实验性社区适配器（诚实成熟度分级）

SpecRule 通过跨平台安全同步（原生兼容 Windows / macOS / Linux）与幂等托管块（`<!-- SPECRULE:START/END -->`，绝不覆盖用户原有规则）提供按需工具适配：默认按当前运行时环境变量与仓库已有目录**按需生成**（仅对共享技能目录或开启 `--symlink` 的工具同步 `.agents/skills/`），避免多余厂商目录。

> **诚实成熟度说明**：当前共 **10 个核心主力（Claude Code / OpenAI Codex CLI / Antigravity / Gemini CLI / GitHub Copilot / Trae / Qoder / DeepSeek Harness (DSH) / ZCode / Universal）已完成真机端到端实测（`verified`，其中 GitHub Copilot Desktop `1.8.0`、Trae CN `3.4.18`、Qoder `0.6.11`、DSH `0.3.0-rc.4`、ZCode `4.2.1` 均通过真实 GUI 会话 Level-2 沙箱闭环与 SHA-256 防篡改核验，实证记录见 [`docs/verification/adapter-verification-v090.md`](./docs/verification/adapter-verification-v090.md)）**；其余 **14 个国际与国产工具属于实验性社区适配（`community / experimental`，未获真实 GUI 会话加载证据前绝不注水标为 `verified`，见 [`docs/verification/gui-ide-verification-protocol.md`](./docs/verification/gui-ide-verification-protocol.md)）**，欢迎实战反馈与 PR 升格。
>
> **透明约束分级（L0 / L1 / L2，详见 `specrule tools --json`）**：
> - **`L2` 宿主原生拦截（`L2-native-hooks`，当前 2 个：`claude`、`antigravity`）**：通过原生插件与 `SessionStart` / `PreToolUse` 生命周期钩子自动注入活规范不变量并拦截冲突目录写入。
> - **`L1` 跨宿主 Git 钩子（`L1-git-hooks`，可选启用）**：通过 `specrule git-guard install` 为任意工具提供无损托管 `pre-commit`（禁提交 `.probes/`、冲突目录与只读 `.stores/`，默认遇 Husky 安全跳过，可传 `--husky` 显式无损接入）；`PreToolUse` 宿主另可显式开启 `workflow.guardDestructiveGit: true` 拦截高危 Git 命令。
> - **`MCP` 跨宿主协议接入（`specrule mcp`，零新增依赖）**：内置纯本地 `stdio` MCP Server（支持 NDJSON 与 `Content-Length` 双帧、5 只读 + 3 受控写工具与 `--read-only` 模式），让 Cursor / Codex / Windsurf / Copilot / Trae / Qoder / Claude 等任意支持 MCP 的宿主直接调用活规范雷达与确定性验审门禁（严格锚定 `--root` 与活跃 Git Worktree，禁传特权绕过参数，零网络监听端口）。
> - **`L0` 软规则模板 + 技能（`L0-soft-rules`，其余 22 个适配器）**：通过静态规则、技能与斜杠命令引导 Agent 遵循流程并在后台执行 `specrule` CLI 校验闭环（无宿主原生 hook 拦截）。

### 第一梯队 — 核心主力与通用标准（10 个真机实测 `verified`）
- **Claude Code**（`claude`）：`.claude/skills/`（含子 Agent 模板 `references/`）、`/sr:*` 斜杠命令（`.claude/commands/sr/`）、跨平台 `SessionStart` + `PreToolUse` 钩子（`.claude/hooks/` + 自动无损合并 `.claude/settings.json`）、`CLAUDE.md`，并内置原生 `.claude-plugin/plugin.json` 与 `marketplace.json`
- **OpenAI Codex CLI**（`codex`）：原生 `.agents/skills/` + `AGENTS.md`
- **Antigravity**（`antigravity`）：`.agents/skills/` + 原生 `.agents/plugins/specrule/`（`plugin.json`、精确 schema `hooks.json`、`rules/AGENTS.md`）+ `AGENTS.md`
- **Gemini CLI**（`gemini`）：`.gemini/skills/`（已真机验证 `gemini 0.65.0` 自动发现 10/10 `[Enabled]` 技能）+ `GEMINI.md`
- **GitHub Copilot**（`copilot`）：`.github/skills/` + `.github/prompts/` + `.github/copilot-instructions.md`（首个通过 `GitHub Copilot Desktop 1.8.0` Level-2 真机隔离 Worktree 会话闭环验证的欧美主流桌面客户端，23/23 SHA-256 完好、完整保留 `.github/instructions/user-custom.instructions.md`）
- **Trae / Trae CN**（`trae`）：`.trae/skills/` + `.trae/commands/` + `.trae/rules/specrule.md`（首个通过 `Trae CN 3.4.18` Level-1 + Level-2 真机 GUI 会话闭环验证的 IDE 适配器，完整保留用户自定义规则）
- **Qoder / 阿里**（`qoder`）：`.qoder/skills/` + `.qoder/commands/` + `.qoder/rules/specrule.md` + 原生 `.qoder-plugin/plugin.json`（已通过 `Qoder 0.6.11` Level-2 真机 GUI 闭环验证，23/23 SHA-256 完好）
- **DeepSeek Harness / DSH**（`dsh`）：`.dsh/skills/` + `AGENTS.md` + `pre-tool-guard.mjs` 小写/只读工具兼容（已通过 `DSH 0.3.0-rc.4` Level-2 真机闭环验证，15/15 SHA-256 完好、完整保留 `AGENTS.local.md`）
- **ZCode / 智谱 Z.ai**（`zcode`）：`.zcode/skills/` + `AGENTS.md` + 原生 `.zcode-plugin/plugin.json`（已通过 `ZCode 4.2.1` Level-2 真机闭环验证，15/15 SHA-256 完好、完整保留 `.zcode/user-custom.md`）
- **通用开放标准**（`universal`）：跨工具开放规范（`.agents/skills/` + `AGENTS.md`）

### 第二梯队 — 国际主流工具（8 个实验性社区适配 `community / experimental`）
- **OpenCode**（`opencode`）、**Devin**（`devin`，精简控制满足 16 KiB `AGENTS.md` 上下文限制）、**Cursor**（`cursor`，原生 `.cursor/rules/specrule.mdc` + `.cursor/commands/`）、**Windsurf**（`windsurf`，规则 + workflows）、**Cline**（`cline`）、**Roo Code**（`roo`）、**Amp**（`amp`）、**Pi Coding Agent**（`pi`，`.pi/skills` + `AGENTS.md`）

### 第三梯队 — 其他国产智能体（6 个实验性社区适配 `community / experimental`）
- **CodeBuddy / 腾讯**（`codebuddy`）、**Qwen Code / 通义千问**（`qwen`）、**Kimi Code CLI / 月之暗面**（`kimi`）、**通义灵码**（`lingma`）、**百度文心快码 Comate**（`comate`）、**心流 iFlow CLI**（`iflow`）

---

## 多语言支持矩阵（零原生依赖词法状态机）

SpecRule 采用轻量零依赖词法状态机（跳过字符串/URL/模板/注释后配平块边界，不引入几十 MB 的原生/WASM 解析器），为以下语言提供开箱即用的自动探测、场景追溯、RED 守恒与探针分派。

> **诚实工程边界说明**：零依赖词法与 RED 守恒机制定位于**防日常 AI 漂移、静默删测与断言削弱的确定性工程护栏**（而非替代完整 AST / 安全沙箱抵抗刻意混淆绕过）。内置支持主流断言及 Mockito `verify(`、C# FluentAssertions `.Should()`、JS `expect.soft`/`expect.assertions`/`expect.extend`；若团队使用自定义表驱动辅助断言（如 `checkCase(...)`），可在 `specrule/config.yaml` 的 `verification.extraAssertionPatterns` 中追加自定义正则（自动做 ReDoS 安全校验）。

| 语言 | 验证命令自动探测 | 场景 `[Sn]` 追溯与块提取 | 断言计数与 RED 守恒 | 盲探针执行（`specrule probe`） |
| :--- | :---: | :---: | :---: | :--- |
| **JavaScript / TypeScript** | npm / pnpm / yarn / bun（`bun run`） | `it` / `test`（含单行箭头函数） | `expect` / `assert` | Vitest / `node --test` 自动运行 |
| **Python** | `pyproject.toml`（`pytest` / `ruff`） | `def test_*`（含 `unittest.TestCase`） | 裸 `assert` / `self.assert*` / `pytest.raises` | `pytest` 自动运行；无 `pytest` 或配置 `unittest` 时自动零残留回退 `python -B -m unittest discover` |
| **Go** | `go.mod`（`go test` / `go vet` / `go build`） | `func Test*` / `t.Run` | `t.Error`/`t.Fatal` / `require.*`/`assert.*` | 包目录临时副本 `go test`（`finally` 自动清理） |
| **Rust** | `Cargo.toml`（`cargo test`/`clippy`/`build`） | `#[test]` / `#[tokio::test]` | `assert!` / `assert_eq!` / `assert_ne!` | 零配置挂载 `tests/sr_probe_exec_*.rs` 并运行 `cargo test --test`（零改 `Cargo.toml`，`finally` 自动清理） |
| **C / C++** | `CMakeLists.txt`（`ctest` / `cmake --build`） | `void test_*` / `TEST` / `TEST_F` / `TEST_CASE` | `TEST_ASSERT_*` / `EXPECT_*` / `ASSERT_*` / `REQUIRE`（支持受信任 `ctest -R` 单目标 RED） | `manual-cmd`（长期诚实边界：绝不入侵改写 `CMakeLists.txt`，通过 `probeTargetDir` + `--cmd` / 受信任 `probeCommand` 执行并自动清理） |
| **C# / .NET** | `*.sln` / `*.csproj`（`dotnet test`/`build`） | `[Fact]` / `[Theory]` / `[Test]` / `[TestMethod]` | `Assert.*`（支持受信任 `dotnet test --filter` 单目标 RED） | `native`（单测试 SDK-style `.csproj` 零配置自动挂载并 `shell: false` 运行 `dotnet test --filter`，禁 `partial`/类名碰撞与 0 测试假绿；多项目自动 fail-closed 要求 `probeTargetDir`） |
| **Java / Kotlin** | `pom.xml` / `build.gradle*`（`mvn`/`gradle`） | `@Test` | `Assertions.*` / `Assert.*`（仓外 `shell: false` 启动器，支持受信任 `mvn -Dtest=` / `gradle --tests` 单目标 RED） | `native`（单模块 Maven/Gradle 零配置自动挂载并 `shell: false` 执行，含锚定 Surefire 计数与 Gradle 新鲜 `TEST-<fqn>.xml` 磁盘防伪；多模块/混编自动 fail-closed 回退 `manual-cmd`） |
| **其他任意语言**（Zig/Swift/Ruby/PHP/Lua…） | 在 `specrule/config.yaml` 配置任意命令 | 测试文件注释写 `@spec S1` 通用兜底 | 文件级 SHA-256 守恒 | `--cmd "<原生测试命令>"` |

---

## 如何在兼容中文的同时保证顶级指令质量？

SpecRule 采用 **双层语言协议（English Commands & Logic Core + User-Language Docs & Chat）**：
1. **英文命令与逻辑骨架**：所有 CLI / 斜杠命令（`/sr:*`、`specrule ...`）以及核心 `SKILL.md` 的工程铁律（`IRON LAW`、`HARD GATE`、`RED → GREEN → REFACTOR`）使用高密度、无歧义的英文指令编写，确保 Claude / GPT / Gemini / DeepSeek / Qwen / GLM / MiMo / Kimi 等主流模型发挥最高指令遵循率。
2. **中文文档与对话流程自动引导**：在 `specrule/config.yaml` 中设置 `language: zh-CN`（或 `en` / `auto`），Agent 全程使用**简体中文**与你沟通、编写 `proposal.md`、`specs/` 与审查记录，并自动内联输出 3 行流程进度与下一步提示；同时解析器同时兼容中英文规范标题（`### Requirement:` / `### 需求:`、`#### Scenario [S1]:` / `#### 场景 [S1]:`、`### Invariant:` / `### 不变量:`）。

---

## 快速上手

> 环境要求：**Node.js >= 20.0.0**（已正式发布至 npm 官方源，并同步至 `npmmirror` 国内镜像，免编译秒装）。

```bash
# 方式 1（推荐，官方 npm 秒装 / 零安装体验）：
npx specrule init
# 或全局安装（国内用户自动兼容 npmmirror 镜像）：
npm install -g specrule

# 方式 2（备选：直接安装最新 GitHub Release 预构建包，无需访问 npm）
npm install -g https://github.com/GodKillerIsVery666/SpecRule/releases/latest/download/specrule.tgz

# 按当前智能体环境自动初始化（仅生成当前运行/仓库已用的那 1 套目录，不强塞无关厂商文件夹）
specrule init --yes --lang zh-CN

# 安全增量同步更新（自动保护用户手改过的 SKILL.md 与自定义 references/，--dry-run 零写入预演）
specrule update --dry-run
specrule update

# 个人本地隐身模式（公司/开源仓库零提交污染：写入 .git/info/exclude，绝不改动 .gitignore 或已跟踪文件）
specrule init --yes --local --lang zh-CN

# 团队共享初始化：御三家 + ZCode + Trae + 全程中文输出（并自动将镜像适配器写入 .gitignore）
specrule init --yes --tools flagship,zcode,trae --lang zh-CN --gitignore-adapters

# 一键初始化：御三家 + 全部国产智能体预设
specrule init --yes --tools flagship,china --lang zh-CN

# 或一键适配全部 24 个工具
specrule init --yes --tools all --lang zh-CN
```

### 跨宿主零依赖 MCP 接入（Cursor / Claude / Codex / Trae / Windsurf / Copilot / Qoder）

无需安装任何额外依赖或开启本地网络端口，直接用一条命令打印对应宿主的原生 `stdio` 配置片段（零磁盘修改）：

```bash
# 为目标客户端生成即插即用的 MCP 配置（支持 cursor|claude|codex|trae|windsurf|copilot|qoder|generic）
specrule mcp --print-config claude
specrule mcp --print-config cursor
specrule mcp --print-config codex

# 只读观察模式（仅暴露 5 个只读工具：context / status / handoff / doctor / validate）
specrule mcp --print-config cursor --read-only
```

默认暴露 **8 个受控工具**（5 只读：`specrule_context` / `specrule_status` / `specrule_handoff` / `specrule_doctor` / `specrule_validate`；3 受控写：`specrule_new` / `specrule_verify` / `specrule_finish`）。所有写操作经 FIFO 队列串行隔离执行，严禁传入 `--trust` / `--allow-no-red` / `--override-tier` / `--force` 等豁免参数，高危 `STRICT` 变更会自动停在 `PROBE_EVIDENCE_REQUIRED` 交由独立盲探针闭环。

### 懒人模式：零命令直接聊天（日常不用记任何指令）

装完 `specrule init` 之后，**你不需要记、也不需要敲任何 `/sr:*` 或 `specrule ...` 命令**，像平时 Vibe Coding 一样直接用大白话提需求即可：

- **小修小改**（例如：“把 CSV 导出中文乱码修一下”）：AI 后台自动走 `quick` 流程（建微规格 → 补边界测试 → 修复 → `finish` 校验归档），直接给你汇报结果。
- **新功能 / 复杂改动 / 支付鉴权**（例如：“给退款接口加上并发防超额和幂等校验”）：AI 会先用 **3–5 句大白话**列出核心规则和不可破坏底线找你确认，你只需回一句**“对 / 改第 2 条 / 开干”**，随后所有 `new` → 规格 → 失败测试 RED 回执 → 实现 → 盲探针 → 归档均由 AI 在底层全自动执行。

### 常用 CLI 命令（主要由 AI 在后台自动执行，手动排查时可选用，支持简写 `sr`）

| 命令 | 说明 |
| :--- | :--- |
| `specrule init [--local\|--gitignore-adapters]` | 初始化 `specrule/` 与工具适配器（`--local` 走 `.git/info/exclude` 零仓库提交污染；`--gitignore-adapters` 仅忽略镜像适配器） |
| `specrule update [--local\|--no-local\|--gitignore-adapters\|--no-gitignore-adapters]` | 安全刷新技能、`references/` 模板、同步 `stores:` 只读跨仓共享规范、裁剪孤立目录与托管规则块 |
| `specrule uninstall [--purge-specs]` | 无损清理 SpecRule 适配器与托管块（默认保留用户规则与 `specrule/` 规范） |
| `specrule new <id> [--mode full\|quick] [--no-tasks] [--touch <globs>]` | 创建变更骨架（`quick` 生成 10 行微 `spec.md`；`full` 支持 `--no-tasks` 与 `--touch` 写集防撞，自动注入本地与外部 `stores:` `Invariant`） |
| `specrule worktree <create\|list\|status\|merge\|remove> [id]` | 一等 Git Worktree 编排（支持 `--slice` 多分片、`--touch` 写集越界检测、安全前置校验合并与 `--clean` 回收） |
| `specrule finish <id> [--notes "..."] [--trust]` | **一键闭环收尾**：`quick`/`light`/`standard` 零阻断告警一步完成验证+审查+归档；`strict` 或存在缺口时自动停在首个失败点 |
| `specrule abandon <id> [--reason "..."]` | 将超时/废弃的僵死变更移入 `changes/abandoned/`，防止阻塞新任务会话 |
| `specrule context [paths...] [--json]` | 活规范雷达：按路径/目录/符号检索关联活规范不变量、绑定契约测试与近期决策（`<=80` 行） |
| `specrule mode <id> full` | 将活跃中的 `quick` 变更单向升级为 `full` 模式 |
| `specrule list [--archived\|--specs\|--json]` | 查看进行中变更、已归档变更与主规范库 |
| `specrule status [id] [--banner] [--json]` | 查看阶段进度条、产物/取证/审查状态 |
| `specrule phase [id] [--brief] [--json]` | 输出针对当前阶段的精简单屏阶段卡（`<=12` 行） |
| `specrule validate [id] [--all] [--strict]` | O(N) 确定性校验 Delta Specs、负向/边界场景、跨变更冲突与竞争目录 |
| `specrule verify <id> [--red] [--close] [--refresh-review] [--trust]` | 机械验签 TDD `--red`→GREEN 断言流、`[Sn]` 场景追溯、Diff-to-Test 透视、活规范契约防缩水与 `.review-brief.md` 生成 |
| `specrule probe <id> [--promote] [--cmd "..."] [--trust]` | 高危 `strict` 档独立黑盒对抗探针执行器（Python 自动回退 `unittest`、Rust 零配置挂载、C#/Java/C++ 受控 `probeTargetDir` 挂载与信任门禁、`--promote` 晋升回归测试） |
| `specrule review <id> [--plan] [--brief] [--adjudicate-probe spec-gap] --stage1 ... --stage2 ...` | 风险分档审查（硬/软 `STRICT` 路径分层 + 纯度逃生；`strict` 硬门禁核验 `specrule probe` 回执与显式裁决） |
| `specrule diff <id> [--json]` | 彩色行级 Unified Diff 预览 Delta Spec 归档合并后的主规范变化 |
| `specrule sync <id> [--dry-run]` | 幂等地将稳定 Delta Specs 中途同步到主规范库并更新 `spec-index.json` |
| `specrule archive <id> [--dry-run] [--skip-specs]` | 原子合并主规范、更新 `spec-index.json`、清理 `.probes/`、静默全库 `validate --all` 并归档 |
| `specrule view [--html [file]] [--json]` | 渲染终端全局看板，或导出零依赖离线单文件 HTML 工程总览报表 |
| `specrule handoff [id] [--temp\|--json]` | 严格只读生成跨会话交接摘要（默认输出 stdout 或系统临时目录，零仓库污染，含 `specHash`/新鲜度与不变量） |
| `specrule git-guard <install\|uninstall\|status> [--husky]` | 跨宿主可选 L1 Git `pre-commit` 守卫（托管段无损包装，禁提交 `.probes/` 与冲突目录，默认跳过 Husky、传 `--husky` 可显式无损接入） |
| `specrule mcp [--root <dir>] [--read-only] [--print-config <target>]` | 零依赖本地 `stdio` MCP Server（5 只读 + 3 受控写工具、双帧/多协议协商、Worktree 隔离锚定与 8 宿主配置片段生成） |
| `specrule doctor [--json]` | 诊断 Node/Git 环境、SHA-256 技能内容一致性、孤儿目录、跨变更冲突与竞争目录 |
| `specrule tools [--json]` | 查看全部 24 个支持工具清单（含 `已实测`/`社区适配` 成熟度与配置状态） |
| `specrule migrate-openspec [--dry-run]` | 兼容工具：无损将已有 `openspec/` 目录导入至 `specrule/` |

---

## 设计边界与适用范围（坦诚说明）

为了保持零原生/WASM 依赖与极简安装体验，SpecRule 明确划定以下工程边界：

- **零依赖词法/正则护栏 ≠ AST/控制流级安全审计器**：`red-receipt` 与 `spec-guardrails` 定位于**确定性防止 AI 漂移、删断言与常见偷懒**；在极端条件宏、动态反射或刻意对抗的控制流早退面前存在固有上限，不等价于编译期 AST 静态安全分析或变异测试（自定义断言可通过 `verification.extraAssertionPatterns` 扩展）。
- **多模块企业构建以 `manual-cmd` 为设计边界**：单模块项目（JS/TS、Python、Go、Rust、单测试 `.csproj`、单模块 Maven/Gradle）开箱支持原生盲探针；多模块 Maven/Gradle、多测试 `.sln`/Unity 工程与 C/C++（`CMakeLists.txt`）默认 fail-closed 退回 `manual-cmd`（可借助 `specrule doctor` 的 `multimodule-advisor` 生成候选 YAML 片段后显式授权）。
- **契约测试守恒保守优先**：重构为参数化测试（`it.each`/`@pytest.mark.parametrize`/`[Theory]`/`@ParameterizedTest`）已自动放行；非参数化合并旧单测若导致静态用例数下降，会保守触发 `CONTRACT_TEST_SHRINK`，须在 Delta Spec 中显式声明 `specrule-migrate-contract` 或 `specrule-retire-contract` 授权。
- **跨宿主约束分级（L0 / L1 / L2 + MCP）**：24 个适配器中 `claude` 与 `antigravity` 提供 L2 原生生命周期钩子拦截，其余 22 个为 L0 静态规则/技能模板，均可直接通过 `specrule mcp` 接入统一确定性门禁与活规范雷达；跨宿主可选 L1 防线（`specrule git-guard install`）保护普通 `.git/hooks/pre-commit`，遇到 **Husky** 默认安全跳过并支持显式 `--husky` 无损追加。

---

## 原生插件安装

本仓库根目录自带开箱即用的原生插件清单：
- **Claude Code**：`.claude-plugin/plugin.json` + `.claude-plugin/marketplace.json` + `skills/` + `hooks/hooks.json`
- **Antigravity**：`plugin.json` + `skills/` + `hooks.json` + `rules/AGENTS.md`

---

## 开源协议与致谢

由 [GodKillerIsVery666](https://github.com/GodKillerIsVery666) 发起并维护。本项目采用 [MIT License](./LICENSE) 开源，相关声明与致谢详见 [NOTICE](./NOTICE)。
