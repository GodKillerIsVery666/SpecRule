# Delta Spec: spec-engine

## ADDED Requirements

### Requirement: Permanent 0.n.x Milestone Compatibility Policy, Out-of-Repo JVM Shell-False Launcher, Maven Single-Module Native Auto-Probe, and Live 3-OS JVM CI
SpecRule SHALL formalize its permanent `0.n.x` rolling-milestone compatibility policy across bilingual docs and `SECURITY.md` (committing additive stability for CLI commands, exit codes, and `specrule/` on-disk formats while marking internal `src/` layouts non-public and removing pre-`1.0` promises), resolve Maven and Gradle strictly outside the repository via a `shell: false` direct `java.exe` launcher on Windows (`plexus-classworlds` / `gradle-launcher`, stripping `JAVA_TOOL_OPTIONS`/`_JAVA_OPTIONS`/`JDK_JAVA_OPTIONS`/`MAVEN_OPTS`/`GRADLE_OPTS`, ignoring `.mvn/jvm.config`, and verifying `realpathSync.native` containment), support zero-config `native` Maven blind probes exclusively for unambiguous single-module root `pom.xml` repositories (stack-aware Java/Kotlin lexical masking, Java ASCII `\uXXXX` rejection, repo-wide class collision blocking, and anchored Surefire zero-test rejection), and verify real Maven/Gradle RED-to-GREEN + offline execution in 3-OS CI with `~/.m2` and `~/.gradle` caching.

#### Scenario [S1]: 永久 `0.n.x` 持续里程碑契约落地并清除全部 `1.0 前`/`pre-1.0` 误导表述
- **GIVEN** `README.md`、`README_en.md` 与 `SECURITY.md`
- **WHEN** 检查版本策略与兼容性声明
- **THEN** 全文不再出现 `1.0 前` 或 `pre-1.0` 承诺，明确声明永久 `0.n.x` 持续里程碑模式，清晰区分稳定公开契约（CLI/退出码/`specrule/` 磁盘格式/Hook 协议）与非公开内部 `src/` 模块边界

#### Scenario [S2]: 仓外 `java.exe` JVM 安全启动器跨平台保持 `shell: false` 并剥离高危环境变量
- **GIVEN** 系统安装目录（仓外非软链）与仓内伪装目录、软链逃逸 JAR、多 JAR 歧义及带 `JAVA_TOOL_OPTIONS`/`_JAVA_OPTIONS`/`MAVEN_OPTS`/`GRADLE_OPTS` 的宿主环境
- **WHEN** 解析 Maven / Gradle 启动器与受信任 RED 特化命令
- **THEN** 合法仓外安装根枚举唯一 `plexus-classworlds-*.jar` / `gradle-launcher-*.jar` 并通过仓外 `java.exe` 以 `shell: false` 启动、剥离全部高危 JVM 环境变量且强制英文输出；仓内路径、软链逃逸或非唯一 JAR 严格 fail-closed 返回 `null`

#### Scenario [S3]: Maven 单模块 `native` 自动盲探针与 Java/Kotlin 栈式词法安全闭环
- **GIVEN** 单模块根 `pom.xml` 仓库（正向）与多模块 `<modules>`、`<packaging>pom</packaging>`、`<skipTests>true</skipTests>`、`.mvn/extensions.xml`、Java ASCII `\u002a` 逃逸、文本块 `"""..."""` 伪造导入及全仓类名碰撞（负向）
- **WHEN** 执行 `getLanguageDriverById('java')`、`detectProbeRunnerCommand`、`probeReferencesProdCode` 与 `buildStrictProbeActionGuidance`
- **THEN** `java` 声明 `autoProbe: 'native'`（`kotlin`/`cpp` 暂保持 `manual-cmd`），Java 文本块不再伪造生产导入，单模块 Maven 探针给出精确类名指引并在无 `mvn` 时仍先校验 ASCII `\u` 逃逸与全仓类名碰撞（报 `PROBE_INVALID`）；多模块/POM 打包/跳过测试/`.mvn` 扩展严格 fail-closed（`PROBE_RUNNER_REQUIRED`），且 Surefire 0-测试/纯跳过/stdout 伪造输出均被判定为失败

#### Scenario [S4]: 3-OS CI 接入 `~/.m2` 与 `~/.gradle` 缓存及真实 Maven/Gradle 离线实机测试
- **GIVEN** `.github/workflows/ci.yml`、`.github/workflows/release.yml` 与 `tests/v0100-jvm-live.test.ts`
- **WHEN** 检查 CI 缓存配置与真实 JVM 端到端测试套件
- **THEN** `ci.yml` 与 `release.yml` 均配置 `actions/cache@v4` 缓存 `~/.m2/repository` 与 `~/.gradle/caches`，`tests/v0100-jvm-live.test.ts` 覆盖真实 `mvn test -Dtest=` RED→GREEN、`-o` 离线复跑、Maven 单模块 `native` 盲探针及 `gradle test --tests` RED→GREEN + `--offline --no-daemon`（本地缺工具链时显式 `skipIf`）

### Invariant: JVM 启动器与 Maven 自动探针严禁使用 `shell: true`、严禁无授信执行仓内 `./mvnw`/`./gradlew` 或读取仓内 `.mvn/jvm.config`，所有外部二进制与 JAR 路径必须经 `fs.realpathSync.native` 校验位于系统安装根内且严格在仓库外部；多模块 POM、类名碰撞与 Surefire 0-测试通过必须 fail-closed。
