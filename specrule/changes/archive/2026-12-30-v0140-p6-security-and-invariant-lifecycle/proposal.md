# Proposal: v0.14.0 P6 Wave 1 — Evidence Fence Guard, Trailing Skip Scan, Audited REMOVED Invariants & Symlink/HEAD Fail-Closed

## Why
P6 战后四模型（氖/氦/Fable 5.2/Opus 5.6）圆桌独立挖出 4 项真实高/中危安全与治理隐患：`parseEvidenceStatus` 未屏蔽代码块且 `formatEvidenceEntry` 固定 3 反引号围栏可被测试 stdout 伪造 `Verification Run`；`scenario-scan` 非 Python 回溯仅 2 行且后置 `#[ignore]`/`@Disabled`/`[Ignore]` 逃过跳过检测；`spec-parser` 把 `## REMOVED Requirements` 内的不变量反向追加进活规范且缺少受控 `## REMOVED Invariants` 通道；`spec-guardrails` 对 `HEAD` 读取异常静默放行，且 `contractTests` 读写缺符号链接越界防护。

## What Changes
- **Capability `spec-engine`**:
  1. `spec-evidence-parser.ts` + `verifier.ts`: 屏蔽代码块解析证据并在 `strictFingerprint && metaVerifiedFingerprint === null` 时拒信未锚定 `mdFp`；`formatEvidenceEntry` 动态防逃逸围栏长度。
  2. `scenario-scan.ts`: 非 Python 回溯提至 12 行并向后扫描属性行封堵后置 `#[ignore]`/`@Disabled`/`[Ignore]`。
  3. `types.ts` + `spec-parser.ts` + `delta-merger.ts` + `plan-engine.ts` + `brief-builder.ts`: 停止从 `## REMOVED Requirements` 收集不变量；支持纯不变量 Delta 与受护栏约束的 `## REMOVED Invariants`（精确匹配、禁删 `specrule-forbid`/`specrule-require` 块、必填理由、先删后增、自动升档 `strict`、拼写近似标题报错）。
  4. `spec-guardrails.ts` + `context-and-integrity.ts` + `store-sync.ts`: `HEAD` 基线读取异常 fail-closed；`contractTests` 读写拦截软链与仓外逃逸。
