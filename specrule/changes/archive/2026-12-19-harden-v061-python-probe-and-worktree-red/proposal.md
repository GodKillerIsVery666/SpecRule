# 变更提案：加固 v0.6.1 Python 探针加载器、标识符分词与多切片 Worktree RED 流程

- **变更 ID**: `harden-v061-python-probe-and-worktree-red` | **模式**: `full`

## 目标与范围（Why & Scope）
- **In Scope**:
  - 修复 `probe-runner.ts` 中 `\bInvariant\b` 误杀 Python/Rust/Go/C 函数名中 `test_Invariant_...`、`TestInvariantAuth`、`test_s1_...` 的问题（保留对 `invariants`、`InvariantX`、无标签、未声明 `[S99]` 的严格拦截）；
  - 将 Python `unittest` 探针回退执行器改为 `importlib.util.spec_from_file_location` + `sys.modules` 预注册的 `argv + shell: false` 加载器，彻底兼容含 `.`/`-` 的合法文件名（如 `__sr_probe_adversarial.test_security.py`），精准区分 0/1/2/5 退出码且零 `__pycache__`；
  - 统一 `probeFileHint(lang)` 消除 `verify.ts`/`finish.ts`/`change-manager.ts`/`probe-runner.ts` 中硬编码的 JS 专有 `__sr_probe_*.test.*` 误导提示；
  - 在 `subagent-playbook.md`、`specrule-worktree/SKILL.md` 中固化“主分支 1 次 RED → 切片 Worktree GREEN → 单次合并”标准顺序与子代理卡顿快速降级条款，并在 `recordRedReceipt` 中仅针对 SpecRule 切片分支 `specrule/<id>-<slice>` 精准拦阻误录 RED。
- **Out of Scope**: 不放宽未声明场景或无标签探针的硬门禁，不全局禁止开发者自带的普通 git worktree。
