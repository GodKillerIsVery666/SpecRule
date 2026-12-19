# 变更提案：多语言严格探针轻量挂载与宿主无关 Subagent 编排剧本（v0.6.1）

- **变更 ID**: `add-v061-probe-mounts-and-subagent-playbook` | **模式**: `full`

## 目标与范围（Why & Scope）
- **In Scope**:
  - 修复 Python 无 `pytest` 环境下 `specrule probe` 卡死：自动回退至 `python -B -m unittest discover`；
  - 为 Rust 提供零配置 `tests/sr_probe_exec_<rand>.rs` 临时集成测试挂载与 `finally` 清理（零改 `Cargo.toml`）；
  - 为 C# / Java / Kotlin / C++ 等编译型语言提供受控通用挂载能力（`// specrule-probe-dir:` / `verification.probeTargetDir` + `verification.probeCommand` 含信任门禁，绝不改构建文件、绝不覆盖或删除既有文件），未配置时保持 fail-closed 并附可复制指引与 `--override-tier` 降档命令；
  - 新增按需加载的 `skills/specrule-execute/references/subagent-playbook.md`（约 50 行），并在 `specrule-execute` / `specrule-worktree` / `specrule-review` 技能正文中显式补回对 3 份子代理模板与剧本的引用（零新增 CLI 命令与顶级技能目录）。
- **Out of Scope**: 不修改用户 `CMakeLists.txt` / `.csproj` / `pom.xml` / `build.gradle`；不新增 CLI 子命令；不强绑任何单一宿主 Subagent API。
