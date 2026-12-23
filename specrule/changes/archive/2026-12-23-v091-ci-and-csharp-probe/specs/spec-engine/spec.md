# Delta Spec: spec-engine

## ADDED Requirements

### Requirement: Deterministic CI Concurrency, Go Live Verification, C# Single-Project Native Auto-Probe, Upgrade Compatibility, and Honest GUI IDE Verification Protocol
SpecRule SHALL guard `.github/workflows/ci.yml` against macOS ARM64 queue starvation via PR-scoped `concurrency` and a 5-job matrix (`exclude: macos-latest + Node 20`), verify real `go test` RED-to-GREEN closures on 3-OS CI, support zero-config `native` C# blind probes exclusively for unambiguous single SDK-style test `.csproj` repositories (`shell: false`, anti-`partial`/anti-collision class filtering, and zero-test false-green rejection), preserve `v0.7`/`v0.8 → v0.9` upgrade compatibility via regression tests, and enforce a two-level GUI IDE verification protocol keeping `trae`/`cursor`/`windsurf` honestly `community` until real GUI session loading evidence is recorded while documenting why C/C++ stays `manual-cmd`.

#### Scenario [S1]: `.github/workflows/ci.yml` 具备仅限 PR 取消的并发锁与 5-job 跨平台矩阵
- **GIVEN** 仓库的 `.github/workflows/ci.yml`
- **WHEN** 检查并发配置与 `strategy.matrix`
- **THEN** 顶层声明 `concurrency`（`cancel-in-progress` 仅在 `pull_request` 生效，绝不取消 `main` 推送），显式排除 `macos-latest` + Node 20（保留 Ubuntu 20/22、Windows 20/22、macOS 22），且不引用已退役的 `macos-13`

#### Scenario [S2]: `go test` 纳入 3-OS 真构建 RED→GREEN 闭环测试且诚实同步验证矩阵
- **GIVEN** `tests/v090-compiled-live-red.test.ts` 与 `docs/verification/adapter-verification-v090.md`
- **WHEN** 在装有 `go` 工具链的 3-OS CI 环境运行真实 Go 套件（缺工具链时显式 `skipIf`）
- **THEN** 无需 `--trust` 即可完成受信任 `go test -run` RED→GREEN 与原生 Go 盲探针闭环并清理临时文件，验证矩阵诚实标注 Go 与 C# 能力并解释 C/C++ 维持 `manual-cmd`

#### Scenario [S3]: C# 单测试 `.csproj` 零配置 `native` 盲探针安全闭环，且对歧义/劫持/空跑严格 fail-closed
- **GIVEN** 包含唯一 SDK-style 测试 `.csproj` 的 C# 仓库（正向）与含多测试 `.csproj`、禁用默认编译项、`partial class` 或类名碰撞/后缀劫持的仓库（负向）
- **WHEN** 执行 `getLanguageDriverById('csharp')`、`detectProbeRunnerCommand`、`probeReferencesProdCode` 与 `buildStrictProbeActionGuidance`
- **THEN** `csharp` 声明 `autoProbe: 'native'`（`java`/`kotlin`/`cpp` 保持 `manual-cmd`）；唯一测试 `.csproj` 自动安全挂载并生成 `shell: false` 的 `dotnet test <proj> --nologo --filter` 计划（支持同命名空间生产类型引用与 C# 探针指引）；多测试 `.csproj`、非 SDK 项目、`partial class` 与已有类名碰撞/后缀劫持均严格报错拒绝，且 0 测试通过输出不得判定为 PASS

#### Scenario [S4]: `v0.7`/`v0.8` 历史仓库升级到 `v0.9` 后 `update`/`doctor`/`validate`/`context` 平滑兼容且损坏配置 fail-closed
- **GIVEN** 缺少新可选字段的旧版 `specrule/config.yaml`、旧 `Write|Edit` Claude Hook、含用户自定义文本的 `AGENTS.md`/`CLAUDE.md` 与旧版活规范护栏
- **WHEN** 执行 `specrule update`、`specrule doctor --json`、`specrule validate --all` 与 `specrule context --json`（以及传入语法损坏配置负向用例）
- **THEN** 正常老仓无缝升级、自动补全 Claude `PreToolUse` matcher、保留全部用户自定义文本与旧护栏且全检通过；语法损坏配置严格 fail-closed 报错且不破坏既有文件

#### Scenario [S5]: GUI IDE 两级防注水验证协议落地且 `Trae CN` 摸底记录诚实保持 `community`
- **GIVEN** `docs/verification/gui-ide-verification-protocol.md`、`docs/verification/adapter-verification-v090.md`、`src/adapters/registry.ts` 与中英文 `README`
- **WHEN** 校验 GUI IDE 转正门槛、本机 `Trae CN` Level-1 摸底证据及适配器成熟度标签
- **THEN** 协议明确要求 Level-1 文件系统校验 + Level-2 真实 GUI 会话加载证据方可转正；`trae`/`cursor`/`windsurf` 保持 `maturity: 'community'`；中英文 `README` 同步 `v0.9.x` 套件数、C# 单项目自动探针与 C/C++ `manual-cmd` 原因说明

### Invariant: 任何编译型自动盲探针严禁修改用户构建文件（`.csproj`/`CMakeLists.txt`）或放宽 `shell: false`，遇到多测试项目歧义、类名冲突或 0 测试通过必须 fail-closed；未获真实 GUI 客户端加载证据绝不将实验性 IDE 适配器标为 `verified`。
