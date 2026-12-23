# 增量规格：spec-engine

## ADDED Requirements

### Requirement: 单模块 Gradle Java/Kotlin `native` 自动盲探针与新鲜 JUnit XML 校验
- `LanguageDriver` 中 `kotlin.autoProbe` 必须升级为 `'native'`（7 语言 `native` + C/C++ 永久 `manual-cmd`），且仅对无歧义单模块根 `build.gradle` / `build.gradle.kts` 仓库启用 `shell: false` 零配置 Gradle 自动盲探针（通过仓外 `resolveSystemJvmToolOutsideRepo('gradle', projectRoot)` + `buildJvmEnvStripOverlay()` + `--no-daemon --rerun-tasks --console=plain` 执行，绝不执行 `./gradlew`）。
- 必须在遇到混合 `pom.xml`+`build.gradle*`、双根构建脚本、多子项目 `settings.gradle(.kts)`（含 `include`/`includeFlat`/`includeBuild`）、嵌套子 `build.gradle*`、`buildSrc/`、`init.gradle*`、`gradle.properties` 危险 `-javaagent:` 选项、自定义 `sourceSets` 测试目录或测试禁用配置（`enabled = false` / `onlyIf { false }` / `ignoreFailures = true` / `junitXml.required = false`）时 fail-closed 回退 `manual-cmd`。
- 执行前必须安全清理目标探针类的旧 `build/test-results/test/TEST-<exactFqn>.xml`（先做全仓类名防撞校验与 symlink/越界校验），执行后必须验证 `BUILD SUCCESSFUL`（拒绝 `NO-SOURCE`/`SKIPPED`/`UP-TO-DATE`/`FROM-CACHE`）以及每个探针类均生成全新非 symlink 的 `TEST-<exactFqn>.xml` 且 `name === exactFqn`、`failures === 0`、`errors === 0`、`tests - skipped >= 1`，规避 macOS/Linux 1 秒 `mtime` 粒度与预埋 XML 伪造。

#### Scenario: [S1] 单模块 Gradle 原生盲探针发现、新鲜 XML 校验与多模块/伪造 fail-closed
- GIVEN 单模块根 `build.gradle(.kts)` 仓库与合法 Java/Kotlin 探针，以及多项目 `include(":sub")`、嵌套子构建脚本、预埋旧 XML 或 `NO-SOURCE`/`UP-TO-DATE` 输出
- WHEN 执行 Gradle 项目发现、原生探针计划生成及 `verifyGradleProbeXmlResults` 校验
- THEN 合法单模块生成 `shell: false` 原生计划并校验全新 `TEST-<exactFqn>.xml` 至少 1 个非跳过通过用例；多模块/伪造/0 测试/静默 `-q` 一律 fail-closed 拦截

#### Scenario: [S2] 人工 60 秒 GUI IDE Level-2 沙盒脚本与适配器诚实分级
- GIVEN 开发者执行 `scripts/prepare-ide-level2-sandbox.mjs --tool trae` 及 `--verify <sandboxDir>`
- WHEN 创建隔离临时 Git 仓库、初始化适配器并核验 SHA-256 清单
- THEN 生成包含 3 条实操提示词的 `LEVEL2_CHECKLIST.md` 与 `sandbox-manifest.json`，完整保留用户自定义规则文件，且 `src/adapters/registry.ts` 中 `trae`/`cursor`/`windsurf` 保持 `community` 不伪造升级

#### Scenario: [S3] `v0.10.0` 发版元数据、7+1 语言矩阵与永久 `0.n.x` 文档一致性
- GIVEN `package.json`、`.claude-plugin/plugin.json`、`.claude-plugin/marketplace.json`、`SECURITY.md`、`CHANGELOG.md`、`ARCHITECTURE.md`、`README.md`、`README_en.md` 与 `docs/verification/adapter-verification-v090.md`
- WHEN 核验版本号与多语言/适配器文档契约
- THEN 版本一致锁定为 `0.10.0` / `0.10.x`，准确记录 7 语言 `native` 自动盲探针 + C/C++ 永久 `manual-cmd` 与 5 核心 + 19 社区适配器，且全仓库不含 `1.0 前` / `pre-1.0` 承诺

#### Scenario: [S4] 3-OS CI Gradle 离线零配置盲探针与 Kotlin `.kt` 探针提示/晋升闭环
- GIVEN `tests/v0100-jvm-live.test.ts`、`src/core/probe-runner/probe-hint.ts` 与 `src/core/probe-runner/orchestrator.ts`
- WHEN 在单模块 Gradle 仓库执行 `--promote`、生成 Kotlin 探针行动指南及 3-OS 离线 Gradle 盲探针回归
- THEN Kotlin `.kt` 生成 `SrProbeAdversarialTest.kt` 行动指南，Gradle Java/Kotlin `--promote` 落入 `src/test/{java|kotlin}/<pkg>/` 且保留公开 Java 类名，3-OS 实时 Gradle 测试覆盖零配置盲探针与临时挂载清理
