# Proposal: v0131-w8-longrun-ux-precision

- **Why**: Track 7A 超长程 25 归档多模型实战现场暴露了 4 处高频真实日常摩擦：Monorepo 路径容器词污染规范雷达、`node:test` `test.each` 既有垫片触发 RED 守恒误报、Pure MCP `specrule_new` 未引导 `noTasks: true` 导致 `TASKS_INCOMPLETE` 多余往返，以及 `RENAMED` 校验报错缺少正文边界说明。
- **Scope (Delta-Only)**: 补齐 Monorepo 路径停用词与精确归属文件的弱关键词抑制（保留跨域契约/符号/护栏召回）；在 RED 收据中按多重集 + 骨架交叉验证放行 RED 阶段既有顶层垫片；保持 `specrule_new` 契约兼容并增强 `noTasks`/`TASKS_INCOMPLETE` 引导；清晰化 `RENAMED` 解析错误指引。
- **Out of Scope**: 不更改 `specrule new` / `specrule_new` 默认 `noTasks` 语义，不改动 12 冻结门面与公开 CLI 退出码。
