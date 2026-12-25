# Delta Specification: probe-runners

## ADDED Requirements

### Requirement: 全仓统一 STRICT 探针新鲜度校验、收尾导流与 Cargo 虚拟 Workspace 只读建议器
引擎 MUST 抽离单一共享探针新鲜度校验 `evaluateFreshProbeReceipt` 供 `phase-brief`、`review-record`、`archive-sync` 与 `finish` 一致复用，严格维持全树 `codeFingerprint` 不可削弱；`specrule probe` 通过后 MUST 输出 `Next: specrule finish <id>` 及全树指纹变动提醒；`phase-brief` 在 `review` 阶段 MUST 对 `light`/`standard` 及已通过新鲜探针的 `strict` 直接推荐 `specrule finish <id>`；`multimodule-advisor.ts` MUST 新增只读 `cargo-virtual-workspace` 探测（单层 `dir/*` 安全展开、排除 `exclude`/软链/越界/非 `[package]` 成员、封顶 8 候选）。

#### Scenario [C7]: 统一探针新鲜度校验驱动 `probe` PASS `Next` 与 `phase-brief` 精准导流且严守全树指纹
- **GIVEN** `strict` 变更在盲探针通过前后、以及探针通过后修改任一文件（含仅补单测）使 `codeFingerprint` 漂移的场景
- **WHEN** 运行 `specrule probe`、`buildPhaseBrief` 与 `evaluateFreshProbeReceipt`
- **THEN** 探针新鲜通过时 `probe` 打印 `Next: specrule finish <id>`（附改文件将刷新指纹提醒）且 `phase-brief` 推荐 `specrule finish <id>`；一旦修改代码或单测致指纹漂移，统一校验 fail-closed 返回非新鲜状态、`phase-brief` 回退推荐盲探针并在报错中给出先补测再 `probe` 提示

#### Scenario [C8]: Rust 虚拟 `[workspace]` 生成安全只读 `manual-cmd` YAML 候选并拒绝软链/越界/单包误报
- **GIVEN** 含 `[workspace] members = ["crates/*"]` 与 `exclude` 的虚拟 Workspace（含合法 `[package]` 成员、无 `[package]` 杂目录、软链成员及 `../outside` 越界项），以及含根 `[package]` 的普通 Rust 单包仓库
- **WHEN** 调用 `detectMultiModuleManualProbeAdvice(projectRoot)`
- **THEN** 虚拟 Workspace 返回 `kind: "cargo-virtual-workspace"` 及仅含合法仓内 `[package]` 成员的 `probeTargetDir` + `cargo test -p <pkg> --tests` 候选片段（过滤 `exclude`/软链/越界/非包目录且零写入 `config.yaml`）；含根 `[package]` 的普通 Rust 仓库不触发误报

### Invariant: STRICT 盲探针 MUST 严格绑定全树 `codeFingerprint` 与 `specHash` 且全仓仅此一套校验函数；`cargo-virtual-workspace` 建议器 MUST 严格只读且拒绝任何软链、Junction 或路径穿越。
