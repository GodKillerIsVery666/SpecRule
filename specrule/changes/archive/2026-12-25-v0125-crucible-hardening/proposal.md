# Change Proposal: v0125-crucible-hardening

## Scope (Delta — Roundtable v101 4/4 共识)
修复项目 C（`quota-gateway`）6 轮跨模型长期演进养蛊暴露的真实引擎缺陷，绝不放松既有安全底线（维持 `STRICT` 全树指纹、`scripts/**` `spawnSync` 强审与 `shell: false` 边界）：
- **P0-1**：`delta-merger.ts` 复用 `spec-guardrails-parser.ts` 在归档/同步时保活合并 `specrule-forbid/require/contracts` 指令（非法语法 fail-closed，严禁写入 `migrate/retire-contract`）。
- **P0-2 & P1-6**：`output-classifier.ts` 汇总多套件结构化执行数消除 Cargo Workspace 误报零测试，并精确区分「测试期望占位错误（invalid）」与「stub 抛 `not implemented`（weak/strong）」。
- **P0-3 & P1-1**：抽取唯一共享探针新鲜度校验 `evaluateFreshProbeReceipt`；`probe` PASS 输出 `Next: specrule finish <id>` 与全树指纹提醒；`phase-brief` 在 `review` 阶段按探针状态直推 `finish`。
- **P1-2**：`archive-sync.ts` 回滚备份改落 `os.tmpdir()/specrule-backups/<repoHash>/`（`mkdtempSync` + `0o700`，成功即删）；`git-guard.ts` 阻断暂存 `specrule/.backup/`。
- **P1-3**：`multimodule-advisor.ts` 新增只读 `cargo-virtual-workspace` 建议器（单层 `dir/*` 安全展开，拒软链/越界/非 `[package]`）。
- **P1-5 & P2-1/2**：`spec-index/helpers.ts` 清理纯数字/长 hex 关键词（≤48）且有显式 `Invariant` 时不混入 Requirement 正文；空 `testCommand`、`SCENARIO_TRACE_INCOMPLETE`（Rust `src/*.rs`）与 `sync --split-plan`（`--plan -`）输出单行提示。
