# Delta Spec: spec-engine

## ADDED Requirements

### Requirement: 跨机协作基线锚点与异机 Worktree 路径安全降级
当变更在未建立本地 `refs/specrule/anchors/<id>` 的异机环境中检出、且 `.specrule.yaml` 记录的 `baseSha` 因原机 amend/rebase 不可达时，`resolveChangeBaselineDiffRange()` MUST 在确保无法洗白 diff 的前提下安全降级（优先复用可达且非 `HEAD^{tree}` 的 `baseTree`，否则仅当存在指向非当前 `HEAD` 严格祖先的追踪/默认主分支 `merge-base` 时降级并标记 `degradedCrossMachine: true`，同时提供显式 `reanchorChangeBaseline()` 能力）；若本地锚点存在且发生漂移、或 `baseTree === HEAD^{tree}` 企图洗白、或无合法历史基线，MUST 仍以 `BASELINE_TAMPERED` fail-closed 拦截。`resolveMetaWorktreePath()` 遇到异机/跨系统绝对路径（如 Windows 盘符路径落在 POSIX 或 POSIX 根路径落在 Windows，或本机不存在的外部绝对路径）MUST 尝试映射至本地 `<repo>-worktrees/<basename>`，若不存在则安全返回 `null`。

#### Scenario: [S1] 跨机不可达基线安全降级与本地篡改 fail-closed
- **WHEN** 异机检出无本地 `refs/specrule/anchors/<id>` 的分支且 `baseSha` 不可达，但 `.specrule.yaml` 保留了非 `HEAD^{tree}` 的可达历史 `baseTree`（或仓库存在严格祖先 `main` `merge-base`）；同时 `.specrule.yaml` 中 `worktree` 字段记录了跨系统异机绝对路径（如 `/Users/alice/repo-worktrees/chg` 或 `D:\other\repo-worktrees\chg`）
- **THEN** `resolveChangeBaselineDiffRange()` MUST 安全降级返回非空 diff 范围且 `degradedCrossMachine === true`，`resolveMetaWorktreePath()` MUST 安全降级为 `null`（或本机同名已注册 worktree 路径）；而若本地 `refs/specrule/anchors/<id>` 存在却篡改 `baseSha`，或用 `HEAD^{tree}` 冒充 `baseTree` 企图洗白，MUST 仍抛出 `BASELINE_TAMPERED`

### Requirement: 非 src 目录项目语言探测
当无显式测试命令线索且无顶层构建清单时，`detectProjectProbeLang()` MUST 除 `src/` 外一并扫描仓库根目录源码文件、Go 惯例目录（`cmd/`、`pkg/`、`internal/`）、Unity `Assets/Scripts/` 及 `lib/`/`app/`/`packages/`（跳过 `.git`/`node_modules`/`tests`/`scripts`/`specrule` 等非生产目录），防止合法非 `src/` 项目被误判回退为 `'js'`。

#### Scenario: [S2] 非 src 布局（Go cmd/pkg、Unity Assets/Scripts、根目录 Python）准确探测
- **WHEN** 在无构建清单且未配置 `testCommand` 的临时项目中分别仅放置 `cmd/server/main.go`、`Assets/Scripts/Player.cs`、`app.py`（根目录）
- **THEN** `detectProjectProbeLang()` MUST 分别准确返回 `'go'`、`'csharp'`、`'python'` 而非误回退 `'js'`

### Requirement: Rust 跨行局部断言增量 Diff 与 Python 多级 PEP 420 命名空间包
`computeDiffToTestAudit()` 扫描 Rust（`.rs`）增量工作区或合并提交 diff 时，若新增/修改行落在多行 `assert!(`、`assert_eq!(`、`assert_ne!(`、`debug_assert!(` 或 `#[should_panic(` 语句内部，MUST 向上向下展开至完整封闭断言语句再执行负向断言计数，且绝不得把普通 `if res.is_err()` 误计入；`resolvePythonUnittestDottedTestFile()` MUST 支持多级嵌套 PEP 420 无 `__init__.py` 命名空间包（如 `tests.unit.auth.test_guard`）。

#### Scenario: [S3] Rust 跨行局部断言不漏计与多级 PEP 420 命名空间包
- **WHEN** 已提交的 Rust 测试文件中已有多行 `assert!(\n    old_ok()\n);`，工作区仅修改中间一行为 `res.is_err()`；同时 Python 仓库存在无任何 `__init__.py` 的 `tests/unit/auth/test_guard.py`
- **THEN** `computeDiffToTestAudit()` MUST 计入该负向断言（`addedNegativeAssertions >= 1`），且对普通 `if res.is_err() {}` 仍计 `0`；`resolvePythonUnittestDottedTestFile()` MUST 解析 `tests.unit.auth.test_guard` 为 `tests/unit/auth/test_guard.py`

### Requirement: Helper 低误报治理（JS 箭头函数与 Python 纯装饰器）
`verifyRedReceiptAtGreen()` 校验新增测试文件外部骨架时 MUST 容忍无副作用、不遮蔽受保护符号、不包裹 RED 块的新增顶层 JS/TS 箭头函数 helper（`const helper = (...) => { ... }` 与表达式体 `const helper = (...) => expr`）以及带白名单纯装饰器的 Python helper（`@staticmethod`、`@classmethod`、`@property`、`@lru_cache`/`@functools.lru_cache`、`@cache`/`@functools.cache`、`@dataclass`/`@dataclasses.dataclass`），同时 MUST 继续严格拦截含 `eval`/`beforeEach`/`skip`/外层符号修改的恶意箭头 helper 以及非白名单/高危 Python 装饰器（`@pytest.fixture`、`@unittest.skip`、`@patch`、带函数调用参数的装饰器）。

#### Scenario: [S4] 合法箭头与纯装饰器 Helper 零误报，恶意 Helper 零漏报
- **WHEN** GREEN 阶段在已录 RED 的 TS/Python 测试文件顶层新增合法 `const makeUser = (id: number) => ({ id, role: 'user' });` 或带 `@staticmethod` / `@functools.lru_cache(maxsize=16)` 的 Python 纯 helper
- **THEN** `verifyRedReceiptAtGreen()` MUST 判定守恒通过（`valid === true`）；而若新增箭头 helper 修改外层受保护符号或含 `eval`/`beforeEach`，或新增 Python helper 带 `@pytest.fixture` / `@unittest.skip` / `@lru_cache(maxsize=evil())`，MUST 判定守恒失败（`valid === false`）

### Requirement: 适配器诚实成熟度分层标识
`specrule tools --json` MUST 在保留 `maturity: 'verified' | 'community'` 向后兼容的同时输出显式 `experimental: boolean` 字段（4 个已实测核心工具为 `false`，20 个未真机实测社区适配器为 `true`），并在 CLI 与中英文 README 中清晰标注“4 个已真机验证（`verified`）+ 20 个实验性社区适配（`experimental / unverified`）”。

#### Scenario: [S5] 适配器 CLI 与 README 诚实标注 experimental 状态
- **WHEN** 执行 `specrule tools --json` 及核查 `README.md`、`README_en.md`
- **THEN** `claude`/`codex`/`antigravity`/`universal` MUST 返回 `maturity: "verified", experimental: false`，其余 20 个适配器 MUST 返回 `maturity: "community", experimental: true`，且双语 README MUST 明确区分 4 个已验证核心与 20 个实验性社区适配

### Invariant: 确定性安全护栏与向后兼容不变量
所有低误报优化与跨机降级 MUST 绝不弱化既有本地锚点防篡改、RED 守恒、契约测试防删及 `maturity: 'community'` 向后兼容契约。
