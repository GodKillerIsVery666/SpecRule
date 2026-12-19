## MODIFIED Requirements

### Requirement: Lightweight Polyglot Probe Mounting and Python unittest Fallback
`specrule probe` SHALL automatically fall back to Python's stdlib `unittest` using an `importlib.util.spec_from_file_location` loader (`python -B -c ... -- <abs-paths>`, registering unique `sr_probe_<i>` module names in `sys.modules`, `shell: false`, zero `__pycache__`) when running `.py` probes without `pytest` or when `verification.testCommand` prefers `unittest`, supporting valid `.py` probe filenames containing dots or hyphens and returning exit code `5` on 0 discovered tests and `2` on syntax/load errors. Static probe tag audits SHALL tokenize identifier words across snake_case and CamelCase so `test_Invariant_*`, `TestInvariant*`, and declared `test_s1_*` match while still failing closed (`PROBE_TAG_UNSPECIFIED`) on `invariants`, `InvariantX`, untagged cases, or undeclared `[S99]` tags. CLI probe guidance SHALL emit language-appropriate probe filenames via `probeFileHint`. For multi-slice worktree execution, `recordRedReceipt` SHALL reject recording RED inside a SpecRule slice branch (`specrule/<changeId>-<slice>` linked worktree) without blocking ordinary developer git worktrees, guiding agents to record 1 RED receipt on the primary branch before creating slice worktrees.

#### Scenario [F1]: 标识符分词准确识别 snake_case / CamelCase `Invariant` 与已声明 `[Sn]`，同时严格拦截 `invariants` / `InvariantX` / 无标签 / 未声明 `[S99]`
- **GIVEN** 声明了 `[S1]`/`[S2]` 与 `Invariant` 的变更及对应 Python/TS 探针文件
- **WHEN** 探针分别使用 `def test_Invariant_path_traversal`、`def TestInvariantAuth`、`def test_s1_valid`（正向），以及 `def test_invariants_foo`、`def test_InvariantX`、无标签 `def test_random`、未声明 `# [S99]`（负向）
- **THEN** 正向全部通过静态标签审计，所有负向均 fail-closed 抛出 `PROBE_TAG_UNSPECIFIED`

#### Scenario [F2]: Python `importlib` 标准库加载器支持含点号/连字符探针文件名、兼容 `@dataclass` 并精准返回 0/1/2/5 退出码且零 `__pycache__`
- **GIVEN** Python 仓库与 `.probes/__sr_probe_adversarial.test_security.py`（含点号与 `@dataclass`）、失败用例探针、语法错误探针、以及 0 用例探针
- **WHEN** 不传 `--cmd` 运行 `specrule probe <id>`
- **THEN** 含点号与 `@dataclass` 探针正常执行返回 exit 0 且零 `__pycache__`；断言失败返回 exit 1；语法错误返回 exit 2；0 用例返回 exit 5

#### Scenario [F3]: 语言感知 `probeFileHint` 消除 Python/Rust/Go/C# 仓库的 JS 专有 `.test.*` 误导提示
- **GIVEN** Python、Rust、Go 与 JS/TS 仓库触发 `STRICT` 探针门或 `PROBE_INVALID` 提示
- **WHEN** 检查 `probeFileHint` 与 `specrule verify`/`finish`/`probe` 输出
- **THEN** Python 仓库提示 `__sr_probe_<name>.py`（含 `unittest.TestCase` 提示）而非 `__sr_probe_*.test.*`；Rust/Go/JS 均给出对应语言正确文件名提示

#### Scenario [F4]: `recordRedReceipt` 精准拦阻 `specrule/<id>-<slice>` 切片工作树误录 RED（不误伤普通开发者工作树），且剧本固化 1-Pass 主分支 RED 顺序与子代理快速降级条款
- **GIVEN** 含 `specrule/<id>-<slice>` 切片 worktree 与普通开发者 `feature/dev` linked worktree 的仓库，以及 `subagent-playbook.md` / `specrule-worktree/SKILL.md`
- **WHEN** 分别在切片 worktree 与普通 linked worktree 中运行 `specrule verify <id> --red`，并检查剧本正文
- **THEN** 切片 worktree 立即 fail-closed 报 `RED_RECEIPT_INVALID` 指回主分支；普通 `feature/dev` linked worktree 照常放行；剧本明确“主分支 1 次 RED → 切片 GREEN → 单次合并”及子代理卡顿快速回退主会话串行完成

### Invariant: `specrule probe` 与 `recordRedReceipt` 的放宽与护栏严禁放行未声明场景标签、无标签用例或永真水探针，严禁产生 `__pycache__` 污染，且绝不误伤开发者自带的普通 git worktree。
