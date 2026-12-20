# 提案：v0.6.6 审后热修全门禁封堵与 PreToolUse Hook 路径实时加固

基于 `sim-suite-v066-probe` 五面零额度探针（M/N/O/Q/R）与 6 跑次活体实战暴露的 2 大 P0 安全/运行时缺陷，经 Swarm `roundtable-v33` 三方签字定稿，在 `v0.6.6` 集中加固：

1. **`verify --refresh-review` 审后热修全链门禁封堵与零副作用拒绝**：
   - 将 `.reviewed-snapshot.json` 升级至 `version: 2`（含 `counterVersion: 2`），废弃旧纯 JS 正则改用统一 8 语言 `countTestCases(content, rel)`，绑定 `artifactsFingerprint`、`livingSpecsHash` 与 `redReceiptPresent`/`redReceiptSha256`；遇到旧 `version < 2` 快照一律拒签 `REVIEW_REFRESH_DENIED`。
   - 刷新前强制通过 `artifactsFingerprint` 严格相等、`livingSpecsHash` 严格相等、`.red-receipt.json` 未被删改且 RED→GREEN 守恒有效、`scanScenarioTraceability` 零未映射/跳过场景、以及既有文件数/行数/次数/风险/`forbid`/契约检查。
   - `--refresh-review` 路径延后写 `.specrule.yaml` 至所有门禁通过后一次原子写回，确保任一门禁失败时 `.specrule.yaml`、`.reviewed-snapshot.json` 与 `spec-index.json` 逐字节零修改。
2. **`hooks/pre-tool-guard.mjs` 实时配置、深层 Realpath 路径归一化与有界 Stdin**：
   - 从 `cwd` 向上定位仓库根（支持 Monorepo 子目录）；始终直接读取 `specrule/config.yaml` 实时 `guardMode` 根除同时间戳读旧 `protocol.json` 的 fail-OPEN 漏洞。
   - 逐段解析最深已存在祖先的 `realpathSync.native`（防 symlink/junction/8.3 短名与 `docs/./plans/`、`docs/x/../plans/` 词法绕过），且仓库外/跨盘符路径直接放行不误拦。
   - 对 stdin 实施 2MB 硬上限并销毁流：`block` 模式 fail-closed 明确提示恢复方式，`warn` 模式 stderr 告警并退出 0。同步通过 `specrule update` 刷新各适配器 hook 副本。

## 改动范围
- `src/core/verifier.ts`, `src/core/change-manager.ts`, `src/commands/verify.ts`, `hooks/pre-tool-guard.mjs`, `tests/v066-hardening.test.ts`
