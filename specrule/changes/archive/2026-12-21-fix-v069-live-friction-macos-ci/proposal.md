# 变更提案：v0.6.9 四模型实战短板修复与 macOS CI 软链边界修正

## 背景与目标
在 `v0.6.8` 推送后，GitHub Actions macOS CI（2/2）因 `managed-block.ts` 向上追溯撞上 `/var -> /private/var` 失败；同时在四题四模型真实端到端实战（DeepSeek v4.1 Flash / MiMo v2.6 Flash / MiniMax m3.1 Flash / SenseNova 6.9 Flash）中，业务代码 13/13 全通过，但暴露出 4 项影响 AI 真实研发体验的门禁过严或提示缺口（其中 M4 Rust 因 1 次 `VERIFY_COMMANDS_UNTRUSTED` + 2 次 `RED_RECEIPT_INVALID` 误杀导致 601s 超时）。

## 变更范围
1. **`src/core/managed-block.ts` & `src/adapters/installer.ts`（P0-CI）**：为 `assertNotSymlinkTarget` 引入可选 `boundaryRoot`（`installer.ts` 传入 `projectRoot`），仅对根之下所有深度段做 `lstatSync`，根之上 `/var -> /private/var`、`/tmp` 及用户软链挂载工作区安全放行。
2. **`src/core/red-receipt.ts` & `src/commands/verify.ts`（P0-Live）**：新增已信任 `config.verification.testCommand` 的无 Shell 安全定向 RED 裁剪（`parseTrustedBaseRedSpecialization`），支持已信任 `cargo test` / `npx vitest run` / `vitest run` / `pytest` / `go test` 的单文件/单目标安全 RED 录制且全程 `shell: false` 零元字符执行；未信任仓库维持 v0.6.8 零信任防线不变。
3. **`src/core/red-receipt.ts`（P0-Live）**：优化 `outsideSkeleton` 在保留全部 19 项 Y1 攻击拦截的前提下，合法放行 GREEN 阶段在原 RED 块外部新增的纯兄弟辅助函数（`function`/`fn`/`func`/`def`，不遮蔽受保护/原块引用符号且无副作用）与不含 RED 块、无钩子、非 `.skip/.only/.todo` 的纯新增 `describe`/`context`/`suite` 分组。
4. **`src/core/validator.ts`（P1-Live）**：修复中文 Quick 微规格 `#### 场景 [S1]:` 因 JS `\b` 非 ASCII 词边界导致的 `MISSING_SCENARIO` 误报。
5. **`src/commands/finish.ts`（P1-Live）**：当 `STRICT` 变更停在 `PROBE_EVIDENCE_REQUIRED` 且存在当次传入的 `--allow-no-red` 豁免时，`Next:` 明确回显含 `--allow-no-red "<reason>"` 的可执行命令。
