## ADDED Requirements

### Requirement: Lightweight Polyglot Probe Mounting and Python unittest Fallback
`specrule probe` SHALL automatically fall back to Python's stdlib `unittest` (`python -B -m unittest discover`) when running `.py` probes in environments without `pytest` or when `verification.testCommand` uses `unittest`. For Rust repositories (`Cargo.toml`), `specrule probe` SHALL mount `.rs` probes as ephemeral integration test copies under `tests/sr_probe_exec_<rand>.rs` (without editing `Cargo.toml`), execute `cargo test --test <name>`, and remove created temporary files/directories in `finally`. For C#, Java, Kotlin, C/C++, and other compiled languages, SpecRule SHALL support safe read-only mounting into a repository-contained target directory declared via `// specrule-probe-dir: <rel-dir>` or `verification.probeTargetDir` paired with `--cmd` or trusted `verification.probeCommand`, refusing path traversal, symlinks, or overwriting existing files. Unconfigured compiled probes SHALL fail closed with `PROBE_RUNNER_REQUIRED` including copy-pasteable config/CLI steps and the explicit `--tier standard --override-tier "<reason>"` escape command.

#### Scenario [P1]: Python 探针在无 `pytest` 或配置 `unittest` 时自动回退 `python -B -m unittest discover` 并零残留运行
- **GIVEN** 含 Python 生产模块与 `.probes/__sr_probe_py.py`（带 `[S1]`/`[S2]` 的 `unittest.TestCase`）的仓库，且 `specrule/config.yaml` 配置 `testCommand: "python -m unittest discover -s tests"`
- **WHEN** 不传 `--cmd` 直接执行 `specrule probe <id>`
- **THEN** 引擎自动通过 `python -B -m unittest discover` 执行探针，不产生 `__pycache__` 污染，成功签发 `exitCode: 0` 防篡改回执

#### Scenario [P2]: Rust 探针自动零配置挂载至 `tests/sr_probe_exec_*.rs` 并在 `finally` 彻底清理（含失败场景与零覆盖保护）
- **GIVEN** 含 `Cargo.toml` 的仓库与 `.probes/__sr_probe_rs.rs`（含 2 个 `#[test]` 用例）
- **WHEN** 使用受控命令执行 `specrule probe <id>`（验证临时挂载路径在执行期存在、且无论命令成败均在 `finally` 清理，且新建空 `tests/` 目录随之回收）
- **THEN** 执行期间临时副本位于 `tests/sr_probe_exec_*.rs` 且 `Cargo.toml` 字节未变；结束后临时文件与空目录彻底清理，既有测试文件 100% 不受影响

#### Scenario [P3]: 通用 `probeTargetDir` / `// specrule-probe-dir:` 挂载安全护栏（Java 类名对齐、禁覆盖既有文件、禁路径穿越、未配置 fail-closed 含降档指引）
- **GIVEN** C# / Java / C++ 探针文件，分别测试：(a) 合法 `probeTargetDir` + `--cmd` 挂载并清理；(b) Java `public class` 与已存在同名文件冲突（负向）；(c) `../outside` 路径穿越或指向 `.git`（负向）；(d) 未配置 `probeTargetDir` 与 `--cmd`（负向）
- **WHEN** 调用 `specrule probe <id>`
- **THEN** (a) 安全挂载并在 `finally` 清理；(b)(c) 立即 fail-closed 拒绝写入不覆盖任何既有文件；(d) 抛出 `PROBE_RUNNER_REQUIRED` 且报错同时包含 `probeTargetDir` / `--cmd` 指引与 `--tier standard --override-tier` 显式降档命令

#### Scenario [P4]: 宿主无关轻量化 Subagent 自动化编排剧本与技能引用补全（零新增顶级技能目录、零新增 CLI 子命令）
- **GIVEN** 升级后的 `skills/` 目录、适配器同步产物与 CLI 命令注册表
- **WHEN** 检查 `skills/specrule-execute/references/subagent-playbook.md`、`skills/specrule-execute/SKILL.md`、`skills/specrule-worktree/SKILL.md`、`skills/specrule-review/SKILL.md` 与 `specrule update`
- **THEN** `subagent-playbook.md` 明确定义硬触发门槛（仅 `>=2` 互斥切片 / `>=3` 文件或 `STRICT` 盲审，1–2 文件禁派子代理）、最小上下文清单、重试升级上限与无子代理降级路径；三份 `SKILL.md` 均显式引用对应 `references/*.md` 模板；顶级技能数保持 10、CLI 子命令数 `<=23`

#### Scenario [P5]: 未受信任仓库的 `verification.probeCommand` 必须受信任门禁保护（防恶意仓库命令注入）
- **GIVEN** 仓库 `specrule/config.yaml` 配置了 `verification.probeCommand` 与 `verification.probeTargetDir`，但该命令尚未经过本地信任登记
- **WHEN** 未传 `--cmd` 直接运行 `specrule probe <id>`
- **THEN** 系统拒绝静默执行未受信任的 `probeCommand`（报错提示需通过 `--cmd` 显式传入或先经 `specrule verify --trust` 信任）

### Invariant: `specrule probe` 的任何临时挂载严禁修改用户构建文件（`Cargo.toml`/`.csproj`/`CMakeLists.txt`/`pom.xml`/`build.gradle`）、严禁覆盖或删除任何既有/已跟踪文件、严禁静默降级或执行未受信任的 `config.yaml` 命令，且临时文件必须在 `finally` 100% 清理。
