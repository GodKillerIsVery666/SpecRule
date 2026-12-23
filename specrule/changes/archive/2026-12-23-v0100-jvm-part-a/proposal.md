# Proposal: v0100-jvm-part-a

- **目标**：落地圆桌 `v66` 定案的 `v0.10.0` Part A：① 正式确立永久 `0.n.x` 持续里程碑契约并清理所有 `1.0 前`/`pre-1.0` 文案；② 实现仓外 `java.exe` 直启 Maven `plexus-classworlds` / Gradle `gradle-launcher` 的 `shell: false` 跨平台安全启动器（剥离 `JAVA_TOOL_OPTIONS` 等 9 项高危环境变量、忽略 `.mvn/jvm.config`、禁未授信 wrapper）；③ 落地 Java/Kotlin 栈式词法遮罩与 Maven 单模块 `native` 自动盲探针（全仓类名碰撞扫描 + Surefire 锚定防 0-测试假绿）；④ 补齐 3-OS CI `~/.m2` / `~/.gradle` 缓存与真实离线 Maven/Gradle RED→GREEN 实测套件。
- **范围**：`src/core/red-receipt/`、`src/core/probe-runner/`、`.github/workflows/ci.yml`、`.github/workflows/release.yml`、`README*.md`、`SECURITY.md`、`tests/`。
- **非目标**：Gradle 单模块 `native` 盲探针与 `Trae CN` 60 秒 Level-2 取证包留待 Part B；剩余 6 个 `src/` 遗留大文件拆清独立归入 `v0.11.0`。
- **增量依据**：增量扩展 `specrule/specs/spec-engine/spec.md`，保持全部既有 56 套测试零回归。
