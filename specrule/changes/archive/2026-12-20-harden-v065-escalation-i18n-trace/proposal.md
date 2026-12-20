# 提案：v0.6.5 升档续接、Unicode 能力名、Python Docstring 追溯与卸载清理加固

基于 `sim-suite-v065-probe` 四面零额度确定性回放与 6 跑次活体实战暴露的 5 项引擎短板，并经 Swarm `roundtable-v31` 三方签字定稿，在 `v0.6.5` 集中修复以下能力且严守安全门禁零降级：

1. **`quick` → `full` `exit 4` 无损升档与风险分类器对齐**：自动升档无损迁移 quick `spec.md`、默认不生成空 `tasks.md`、记录 `escalatedFromQuick` 审计字段并修正自相矛盾文案；`STRICT` 风险识别补齐 `createHmac`/`timingSafeEqual`/`hmac.new`/`hmac.compare_digest` 与边界切词 `token`/`tokens`（反例 `tokenizer.ts` 零误报）；拒绝空白 `--allow-no-red` 且绝不自动豁免 RED。
2. **Unicode/CJK 能力名安全归一化**：新增 `sanitizeCapabilityName` 支持中文等 Unicode 目录名，直接拒绝空串、路径穿越、非法字符与 Windows 保留设备名（抛 `INVALID_CAPABILITY_NAME`）。
3. **Python 语法位置 Docstring `[Sn]`/`@spec Sn` 追溯**：识别 `def test_*` / `async def test_*` 首条逻辑语句的非 f/b 字符串 docstring（上限 40 行，严格缩进边界）并支持多装饰器 skip 判定。
4. **卸载空父目录白名单清理与 `worktree list` `quotepath=false`**：卸载后逐级清理受控白名单内的空父目录（防符号链接与越界）；`worktree list` 强制 `-c core.quotepath=false`。
5. **陈旧活跃变更 `STALE_CHANGE` 可操作提示**：停滞 ≥14 天在 `CROSS_CHANGE_CONFLICT` 与 `list` 标注 `[STALE: Xd]` 及 `specrule abandon` 命令（纯告警不自动删除）。

## 改动范围
- `src/types.ts`, `src/core/errors.ts`, `src/core/paths.ts`, `src/core/change-manager.ts`, `src/commands/verify.ts`, `src/commands/finish.ts`, `src/core/review-planner.ts`, `src/core/traceability.ts`, `src/adapters/installer.ts`, `src/core/worktree-manager.ts`, `src/core/validator.ts`, `src/commands/list.ts`, `tests/v065-hardening.test.ts`
