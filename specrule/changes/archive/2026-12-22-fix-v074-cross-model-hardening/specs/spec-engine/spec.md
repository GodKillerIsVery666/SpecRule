# Delta Spec: spec-engine

## ADDED Requirements

### Requirement: 多语言盲探针隔离与可发现晋升命名
`specrule probe` 在静态审计阶段 MUST 按语言词法去注释并归一路径后，严格拦截引用 `tests/` 测试辅助代码的多语言导入（包括 Python `from/import tests`、`from .tests`、`importlib.import_module`、`__import__`、`runpy`、`sys.path` 指向 `tests`、JS/TS `from`/`require`/`require.resolve`/动态 `import()`/`vi.mock`/`jest.mock`、Go `.../tests` 与 C/C++ `#include "...tests/..."`），且 `probeReferencesProdCode()` MUST 不得因跨行正则将 Python `import unittest\nfrom ...` 误判为引用生产代码；`specrule probe --promote` MUST 按目标语言测试发现规范生成可被默认测试发现器执行的合法文件名（Python 为 `test_probe_<snake_id>_<snake_suffix>.py`，Rust 为合法下划线标识符，Go 保持 `_test.go`，JS/TS 保持 `probe-<id>-*.test.*` 向后兼容）。

#### Scenario: [S1] 多语言 tests 导入阻断与跨行穿透修复
- **WHEN** Python 探针仅包含 `import unittest\nfrom tests.test_token_guard import TestTokenSmoke`、`import tests.helper`、`importlib.import_module("tests.foo")`、`sys.path.insert(0, "tests")`，或仅包含 `import unittest\nfrom math import floor`（无任何生产代码导入），或 JS/TS 探针通过动态 `import('../tests/helper.js')`、`require.resolve('src/../tests/x')` 导入测试目录
- **THEN** `specrule probe` MUST 以 `PROBE_INVALID` 拒绝执行；而合法多行 JS/TS `import {\n  fn\n} from '../../../../src/mod.js'` 与 Python 合法生产模块导入 MUST 正常通过静态审计

#### Scenario: [S2] 多语言 probe --promote 可发现规范命名
- **WHEN** 对 `.probes/__sr_probe_token.py`（或 `.probes/test_sr_probe_token.py`）、Rust `.probes/__sr_probe_gate.rs`、Go `.probes/sr_probe_gate_test.go` 与 TS `.probes/__sr_probe_auth.test.ts` 执行 `specrule probe <id> --promote`
- **THEN** Python 晋升为合法模块名且匹配 `unittest discover -p "test_*.py"` 与 `pytest` 的 `tests/test_probe_<snake_id>_<snake_suffix>.py`（无连字符、不叠前缀、不静默覆写既有不同内容文件），Rust 晋升为下划线合法标识符 `.rs`，Go 保持 `_test.go`，TS 保持 `tests/probe-<id>-auth.test.ts` 向后兼容

### Requirement: Python RED 守恒作用域精确判定
`verifyRedReceiptAtGreen` 校验新增 Python 测试块（`blockKind === 'python'`）的外层共享符号写保护时 MUST 遵循 Python 作用域语义：跳过函数调用括号内的关键字参数（如 `self.subTest(expires_at=expires_at)`）及局部赋值/`for`/`with as` 变量，仅在块内显式声明 `global`/`nonlocal` 指向受保护外层符号时触发外层裸赋值拦截；模块顶层篡改、属性/下标写操作与 `globals()`/`vars()`/`setattr`/`__dict__`/`monkeypatch`/`unittest.mock` MUST 继续严格阻断。

#### Scenario: [S3] Python 关键字参数零误报与真实外层篡改零漏报
- **WHEN** 已录 RED 的 Python 测试文件顶层存在含 `expires_at` 形参的辅助函数与全局常量 `SECRET`，GREEN 阶段新增测试方法包含 `for expires_at in (1, 2): with self.subTest(expires_at=expires_at):` 或局部变量赋值 `SECRET = "local"`
- **THEN** `verifyRedReceiptAtGreen` MUST 判定守恒通过（零误报）；若新增测试块包含 `global SECRET` 并重绑 `SECRET = "tampered"`，或通过 `SHARED[0] = 1`、`SHARED.val = 1`、`globals()["SECRET"] = "x"`、`setattr(...)` 篡改外层共享状态，MUST 判定守恒失败（`valid === false`）

### Requirement: 审前 RED 豁免与审后受限刷新无死锁协作
`ReviewedWorkspaceSnapshot` v2 MUST 在审查快照中记录 `allowNoRedReasonAtReview` 与各测试文件的 skip/only/xfail 跳过标记基线（旧快照缺失字段按 fail-closed 未豁免处理）。当变更在**审前**已通过有效 `--allow-no-red` 豁免过审、审后未删改 `.red-receipt.json` 且豁免理由未变、同时满足全部 6 重受限刷新门禁（含测试文件/用例/断言零缩水与零新增 skip/only/xfail 标记）时，`specrule verify <id> --refresh-review` MUST 成功刷新审查并写入审计记录；若审前未豁免、审后新增或篡改豁免理由、组合 `--refresh-review --allow-no-red`、或在审后新增 skip/only/xfail 标记，MUST 以 `REVIEW_REFRESH_DENIED` 拒绝。

#### Scenario: [S4] 审前豁免受限刷新解死锁与审后逃逸阻断
- **WHEN** `standard` 变更在 `review` 前已记录 `.red-receipt.json` 并通过 `--allow-no-red "<reason>"` 完成验证与过审，审后仅做有界修复（≤2 文件、≤40 行、零删断言、零新增 skip）并执行 `specrule verify <id> --refresh-review`
- **THEN** 刷新 MUST 成功（`refreshCount === 1`）并追加审计记录；若审前未豁免却在审后改坏 RED 块、或审后篡改 `allowNoRedReason`、或审后在测试文件中新增 `it.skip`/`@unittest.skip`/`@pytest.mark.xfail`、或传 `--refresh-review --allow-no-red`，MUST 以 `REVIEW_REFRESH_DENIED` 拒绝

### Requirement: PreToolUse 只读外部 Store 与分段 Shell 写入护栏
`hooks/pre-tool-guard.mjs` MUST 同时保护冲突计划目录（`docs/plans/`、`docs/superplans/`、`openspec/changes/`）与只读外部规范存储缓存（`specrule/.stores/`、`specrule/stores.lock`），覆盖 `Write`/`Edit`/`MultiEdit`/`NotebookEdit` 路径参数以及按引号感知逻辑分段（`;`/`&&`/`||`/`|`）的 Shell 命令写入汇聚（`>`、`>>`、`>|`、`tee`、`Set-Content`、`Add-Content`、`Out-File`、`New-Item`、`Remove-Item`、`cp`/`mv`/`rm`/`touch`/`mkdir`、`sed -i`、`[IO.File]::Write` 等），同时保证纯只读命令与无重定向写汇聚的 `specrule sync --stores` / `specrule context` 零误报；适配器安装器与 `hooks.json` MUST 将 `PreToolUse` matcher 同步扩展覆盖 `MultiEdit|NotebookEdit|Bash` 与 `run_command`。

#### Scenario: [S5] PreToolUse 只读 Store 与 Shell 分段写入拦截
- **WHEN** `guardMode: block` 下触发 `Edit`/`Write`/`MultiEdit` 修改 `specrule/.stores/org/spec.md` 或 `specrule/stores.lock`，或触发 `Bash` 执行 `echo hi > docs/plans/x.md`、`Set-Content docs/plans/x.md "hi"`、`specrule status; echo x > docs/plans/a.md`、`specrule status > docs/plans/a.md`、`tee specrule/.stores/org/spec.md`
- **THEN** `pre-tool-guard.mjs` MUST 拦截拒绝（deny / exit 2）；而对 `cat specrule/.stores/org/spec.md`、`rg foo docs/plans`、`git status`、`echo ok 2>&1`、`specrule sync --stores`、`specrule context src/a.ts --refresh-stores` MUST 静默放行零误报

### Invariant: 确定性安全护栏向后兼容不变量
本次 5 项加固 MUST 保持既有 JS/TS 盲探针与 `--promote` 命名、6 重 `--refresh-review` 防逃逸边界、以及 `PreToolUse` 对仓库外路径和只读命令的零误报行为完全兼容，任何旧快照、非法路径或跨语言测试绕过均 fail-closed 拦截。
