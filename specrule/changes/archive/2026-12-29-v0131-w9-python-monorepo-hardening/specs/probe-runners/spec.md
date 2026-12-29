# Delta Specification: probe-runners

> 增量说明：遵循 `specrule/specs/probe-runners/spec.md` 与 `specrule/specs/tdd-verification/spec.md` 既有不变量，仅追加 Wave 9 Python Monorepo 实战实锤的三项修复。

## ADDED Requirements

### Requirement: Python Monorepo 与 `src/` 布局盲探针合法导入提示与安全 `PYTHONPATH`
`buildStrictProbeActionGuidance` 与 `detectProbeRunnerCommand` MUST 沿仓内非软链 `__init__.py` 解析真实 Python 包根与合法 `dottedModule`（剥离 `__init__.py`、绝不把带连字符的服务目录拼进 `from ... import`），并仅基于探针显式导入与变更目标将已验安全（非软链、严格在仓内、顶层无标准库撞名模块如 `json.py`/`unittest.py`）的包根注入 `PYTHONPATH`。

#### Scenario [S1]: Python Monorepo 探针生成合法导入提示、自动解析 `PYTHONPATH` 并阻断标准库遮蔽
- **GIVEN** `services/recon-api/recon_api/journal.py`、`src/my_pkg/__init__.py` 与含 `json.py` 的碰撞目录
- **WHEN** 生成 `STRICT` 探针提示并脱离外部 `PYTHONPATH` 运行原生 Python `unittest` 盲探针
- **THEN** 提示输出 `from recon_api.journal import ...` 与 `from my_pkg import ...`（无连字符语法错），原生探针自动注入安全包根后成功通过，且含标准库撞名或软链的目录绝不注入 `PYTHONPATH`

### Requirement: Python GREEN 新增测试块的良性非跳过装饰器 RED 守恒
`computeOutsideSkeleton` 在开启 `ignoreNewSafeImports` 时 MUST 仅对 GREEN 阶段**新增**的 Python 测试函数（不在 `redBlockIds` 中）安全吸收紧邻同缩进、白名单前缀（`@patch`/`@unittest.mock.patch`/`@pytest.mark.parametrize`/`@parameterized`）且未剥离全文本不含 `skip`/`xfail`/`lambda`/`eval`/`exec`/`builtins`/`sys.`/`os.`/`subprocess` 等危险项的装饰器；已有 RED 测试块的任何装饰器变动 MUST 继续 100% 阻断。

#### Scenario [S2]: 新增 `@patch` 测试块通过守恒，危险装饰器与已有 RED 块装饰器改动全量拦截
- **GIVEN** 已记录 RED 收据的 Python `unittest.TestCase` 文件
- **WHEN** GREEN 阶段分别追加合法单行/多行 `@patch(...)` 新测试、带 `@patch("builtins.eval")` / `@patch("x", new=eval("1"))` / `@patch("x", new=lambda: 1)` / `@unittest.skip` 的新测试，或给已有 RED 测试加装饰器
- **THEN** 仅合法 `@patch`/`@parametrize` 新测试返回 `valid: true`，其余全部 fail-closed 返回 `valid: false`

### Requirement: Python `unittest discover -s/-t/-p` 安全 RED 特化与测试发现对齐
`specializeUnittestRed` 与 `extractExplicitTestFilesFromCommand` MUST 安全放行首位 `discover` 子命令（仅限 `-s`/`-t`/`-p`/`-v`/`--verbose`/`-f`/`--failfast`），逐段校验 `-s`/`-t` 非软链且在仓内、`-t` 为 `-s` 祖先或相等、`-p` 为单星号测试文件名模式且命中 >=1 仓内非软链测试文件。

#### Scenario [S3]: 合法 `unittest discover -s/-t/-p` 免审特化并同步发现测试，越界/软链/空匹配全量拒绝
- **GIVEN** 受信基准命令为 `python -m unittest discover ...` 的 Python Monorepo
- **WHEN** 分别传入合法 `discover -s services/recon-api/tests -t services/recon-api -p "test_*.py" -v` 与越界 `-s`、非祖先 `-t`、宽通配 `-p "*.py"`、混用位置参数、`-k` 或空目录
- **THEN** 合法命令特化成功并精确发现匹配测试文件，所有非法变体均被拒绝

### Invariant: Wave 9 Python 引擎修复绝不得放松标准库防遮蔽、软链防逃逸与 RED 装饰器防跳过红线
- 严禁向 `PYTHONPATH` 注入全仓盲扫结果、仓外软链或含标准库撞名文件的目录；严禁吸收任何 RED 既有测试块装饰器或含 `skip`/`lambda`/`eval`/`builtins` 的装饰器；`specrule-forbid` 保持原文 fail-closed 扫描。
