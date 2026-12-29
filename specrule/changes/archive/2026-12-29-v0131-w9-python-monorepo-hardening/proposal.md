# Proposal: v0131-w9-python-monorepo-hardening

- **Why**: Wave 9 Python 3.14 + Java 17 双栈企业仓 `recon-ledger` 6 轮真实实战现场实锤 3 处 Python 引擎缺陷：Monorepo/`src/` 布局盲探针吐出非法连字符导入语法且缺包根 `PYTHONPATH`、GREEN 新增带 `@patch(...)` 装饰器的合法 Python 测试误触发 RED 守恒报错、`python -m unittest discover -s/-p` 无法走免审 RED 特化。
- **Scope (Delta-Only)**: 按 `v120` 四模型圆桌共识新增 `probe-runner/python-paths.ts` 与 `red-receipt/python-decorators.ts`，修通 Python Monorepo 探针导入提示与安全 `PYTHONPATH`（防 stdlib shadowing 与软链逃逸）、仅对 GREEN 新增 Python 测试块安全吞并白名单非跳过装饰器（原样审全文本禁 `eval`/`builtins`/`lambda`/`skip`）、并安全放行首位 `unittest discover -s/-t/-p`（逐段禁软链、`-t` 须为 `-s` 祖先、同步测试发现）。
- **Out of Scope**: 按圆桌 4/4 共识保持 `specrule-forbid` 原文扫描（不剥离 Python docstring）；不改动 12 冻结门面与公开 CLI 退出码。
