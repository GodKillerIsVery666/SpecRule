# 变更提案：v0110-step-a-adapters

## 目标与范围
落实 `v82` 四模型圆桌 Step A 共识，基于本机实测的 **DSH `0.3.0-rc.4`**、**ZCode `4.2.1`** 与 **Qoder `0.6.11`** 一手官方规范，完成三大国产主力客户端深度适配升级（保持默认 `init` 零入侵与诚实 `verified` 底线）：
1. 升级 `hooks/pre-tool-guard.mjs` 兼容 DSH 小写工具名，严格放行只读工具（含 `read`/`read_image`/`str_replace_editor(command="view")`），继续拦截全部写入与变异命令；
2. 补齐 `ZCODE_*`、`QODER_*` 与 `DSH_PLUGIN_ROOT` 运行时环境自动探测；
3. 在仓库根目录提供版本锁死的原生插件清单 `.zcode-plugin/plugin.json` 与 `.qoder-plugin/plugin.json` 并纳入 `package.json#files` 与 `docs-consistency` 守卫；
4. 扩展 `scripts/prepare-ide-level2-sandbox.mjs` 完整支持 `dsh`（含 `AGENTS.local.md` 保护）与 `zcode`（与既有 `qoder` 并行），为真机 Level-2 实测与 `v0.11.0` 升格铺路。
