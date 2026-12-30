# 提案：工作约定跨压缩保活机制（Working Agreements Compaction Survival）

- **背景**：长程对话经多次自动上下文压缩后，代码级活规范可由 `spec-index` 恢复，但用户在对话中定下的长期协作纪律与成本红线（如外部模型请求预算、推送红线、评审节奏）会因未落盘或未重注入而遗忘。
- **范围**：新增 `src/core/working-agreements.ts`，支持个人私有 `specrule/local-rules.md`（不计入代码指纹、受 `handoff --out` 保护）与团队共享 `specrule/project.md` 的约定区块提取，并在 `hooks/session-start.mjs`、`specrule handoff`、`specrule new` 与 `specrule context` 中按最高优先级保活注入。
- **边界**：对未填写约定的默认初始化仓库 100% 零额外输出；所有文件读取严格防软链/仓外逃逸与围栏/注释伪造；全仓模块化 `.ts`/`.mjs` 保持 `< 700` 行与 0 环依赖。
