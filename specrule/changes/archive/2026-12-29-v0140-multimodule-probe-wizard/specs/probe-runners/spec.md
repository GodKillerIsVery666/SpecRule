# Delta Specification: probe-runners

## ADDED Requirements

### Requirement: 企业多模块交互式探针配置向导与注释保活写入
`specrule doctor` MUST 支持 `--setup-probe` 与 `--module <label>` 选项（不新增第 27 个顶层子命令），并在独立模块 `src/commands/doctor-probe-setup.ts` / `doctor-probe-setup-yaml.ts` 中基于 `detectMultiModuleManualProbeAdvice` 提供安全的多模块/编译型手动探针配置闭环：
- 使用 `YAML.parseDocument` + `writeFileAtomically` 更新 `specrule/config.yaml` 中的 `verification.probeTargetDir` 与 `verification.probeCommand`，完整保留文件内既有注释与无关字段，写入前校验 `assertSafeProjectPath`、合法配置与非别名/非锚点 `verification` 映射，损坏 YAML 或符号链接一律 fail-closed。
- `--module <label>` 仅接受与候选 `label` 精确匹配的非交互写入且绝不自动授信；无 `--module` 且非交互/`--json`/`--yes` 时绝不猜测模块或改写 `config.yaml`，仅返回候选清单与 `--module` 指引。
- 交互式 TTY（含 `specrule init` 检测到未配置多模块时的复用）提供编号菜单（`0`/回车默认跳过，非法输入安全取消）、已配置覆盖确认 `[y/N]` 以及独立显式授信确认 `[y/N]`（默认 `N`，确认后通过 `trustAdditionalVerificationCommands` 合并进本机信任集而不覆盖既有受信任验证命令）。
- 默认 `specrule doctor` 与 `specrule init --yes` 保持只读/零静默猜选，仅输出 `specrule doctor --setup-probe` 可执行指引。

#### Scenario [S1]: `--setup-probe --module <label>` 跨生态注释保活写入、不自动授信且翻转 `doctor` 为绿灯
- **GIVEN** 含自定义 YAML 注释的多模块 Maven、Gradle、C# 多测试 `.sln`、Unity、CMake 或 Cargo 虚拟工作区仓库
- **WHEN** 执行 `specrule doctor --setup-probe --module <label>`（含 `--json`）
- **THEN** 精确写入对应候选的 `verification.probeTargetDir` 与 `verification.probeCommand`，原有注释与配置键完整保留，绝不写入机器信任库且输出显式 `--trust` 指引，随后 `specrule doctor --json` 的多模块检查项由 `warn` 变为 `ok`

#### Scenario [S2]: 非交互零篡改与非法选项、损坏 YAML、别名锚点及软链逃逸 fail-closed
- **GIVEN** 多模块仓库在非 TTY/`--json` 下不带 `--module` 运行 `--setup-probe`，或分别传入未配对 `--module`、`--setup-probe --fix`、未知 `--module`、损坏 YAML、带锚点/别名的 `verification`、缺失配置或软链 `specrule/config.yaml`
- **WHEN** 执行 `specrule doctor --setup-probe` 或 `applyMultiModuleProbeToConfigYaml`
- **THEN** 非 TTY 无 `--module` 返回结构化候选且零写入 `config.yaml`；所有非法选项、未知模块、损坏/锚点 YAML 与软链路径均 fail-closed 报错拒绝且保持原文件零改动

#### Scenario [S3]: 交互式 TTY 菜单、取消、覆盖保护、显式 `[y/N]` 增量授信与 `init` 复用
- **GIVEN** 注入确定性交互回调的 TTY 会话（覆盖 `runProbeSetupWizard` 与 `runInitCommand`）及隔离本机信任库（含已授信 `testCommand`）
- **WHEN** 用户分别输入回车/`0`/非法选项、选择模块后对授信回车/`n`、选择模块后对授信输入 `y`、在已配置仓库拒绝/确认覆盖，或在多模块仓库重跑 `init`
- **THEN** 取消或非法输入零写入；拒信仅写配置不写信任库；确认 `y` 通过 `trustAdditionalVerificationCommands` 追加 `probeCommand` 且保留既有受信任命令；已有配置受覆盖确认保护且 `init` 重跑保留既有探针字段

#### Scenario [S4]: 默认 `doctor` 只读、`init --yes` 不自动猜选且 CLI 严格保持 26 个子命令
- **GIVEN** 多模块仓库与 `src/cli.ts`
- **WHEN** 执行默认 `specrule doctor`、`specrule init --yes` 与 `formatMultiModuleAdviceBlock`
- **THEN** 默认 `doctor` 与 `init --yes` 绝不写入 `probeTargetDir`/`probeCommand`，输出包含 `specrule doctor --setup-probe` 指引，且 `src/cli.ts` 保持严格 26 个顶层子命令

### Invariant: 多模块探针配置向导绝不得在非交互/`--yes`/`--module` 路径下静默猜选模块或自动授信命令，绝不得破坏既有 `specrule/config.yaml` 注释、跟随软链或覆盖既有受信任验证命令集，且不得增加顶层 CLI 子命令数量。
