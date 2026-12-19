# 变更提案：v0.6.3 跨语言风险分词、8 语言统一契约计数与非标准 Git 边界加固

- **变更 ID**: `harden-v063-crosslang-and-git-edges` | **模式**: `full`

## 目标与范围（Why & Scope）
- **In Scope**: 按 Swarm `roundtable-v26` 三方全票定稿落地 5 项合批加固：
  1. `review-planner.ts`：新增路径词元 CamelCase 精确匹配通道，修复 Java/C#/Kotlin 的 PascalCase 风险文件名（`AuthController.java`、`PaymentService.cs`、`LedgerPager.java` 等）绕过风险分档缺陷；
  2. `traceability.ts` + `spec-index.ts`：统一按扩展名分流的 8 语言 `countTestCases`（剥注释、排跳过/套件包装），并引入 `ContractTestBaseline.counterVersion = 2` 与冻结 `legacyV1Count` 双重校验，实现旧 `spec-index.json` 零误拦且防绕过迁移；
  3. `red-receipt.ts`：`findRegisteredSliceWorktreeMatch` 改用 `git worktree list --porcelain -z`（含旧版 Git 非 `-z` 降级）统一覆盖标准仓、`--separate-git-dir`、submodule 与 bare 仓；
  4. `red-receipt.ts`：`extractExplicitTestFilesFromCommand` 支持白名单等号连写参数（`--test=`/`--test-file=`/`--tests=`/`--file=`/`-t=`）、带空格引号与跨平台反斜杠归一及 `realpathSync.native` 逃逸防护；
  5. `review-planner.ts`：`collectGitDiffSummary` 改用 `--numstat --no-renames --no-ext-diff --no-textconv -z` 生成永不截断的 `Tracked Diff Stat`，彻底消除超深路径 `specrule/` 泄漏。
- **Out of Scope**: 不修改外部 CLI 子命令数量、不改变既有单仓 146 项单测既有语义；版本号升至 `0.6.3` 并仅本地归档提交，待下一轮实战验证通过后再打 tag 发布。
