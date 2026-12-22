# Proposal: harden-v080-stability-and-dx

## Why
在完成 `v0.8.0` Phase 1–2 五大核心模块纯架构拆解（`dc48286`）后，针对 `roundtable-v51` 拍板的 5 项高优先级稳态与开发者体验（DX）硬边界集中补齐：跨机协作基线锚点与异机 worktree 路径降级、非 `src/` 项目语言探测、Rust 跨行局部 `assert!` 增量 diff 与 Python 嵌套 PEP 420 锁定、JS 箭头函数 helper 与 Python 纯装饰器 helper 低误报治理，以及适配器 `experimental/unverified` 诚实分层标注。

## What Changes
- `src/core/git-commits.ts`、`src/core/worktree-manager/ownership.ts`：跨机无本地 `refs/specrule/anchors/<id>` 且历史 `baseSha` 不可达时，安全降级至可达且非 `HEAD^{tree}` 的 `baseTree` 或与上游默认分支的严格祖先 `merge-base`（同时提供 `reanchorChangeBaseline()`），本地锚点防篡改 100% 保持 fail-closed；`resolveMetaWorktreePath` 识别跨系统/异机绝对路径并安全降级。
- `src/core/probe-runner/static-audit.ts`：`detectProjectProbeLang` 无清单/命令线索时扩展扫描仓库根目录、Go `cmd/`/`pkg/`/`internal/`、Unity `Assets/Scripts/` 及 `lib/`/`app/`/`packages/`。
- `src/core/traceability/diff-audit.ts`：Rust 增量 diff 自动展开跨多行 `assert!`/`assert_eq!`/`assert_ne!`/`debug_assert!`/`#[should_panic(` 语句块，防止局部改行漏计负向断言。
- `src/core/red-receipt/skeleton-guard.ts`：在保持全部既有红队安全底线（禁 `eval`/`skip`/`beforeEach`/外层符号修改）前提下，容忍无副作用 JS/TS 箭头函数 helper 与白名单纯 Python 装饰器 helper（`@staticmethod`/`@classmethod`/`@lru_cache`/`@cache`/`@dataclass`）。
- `src/commands/tools.ts`、`src/i18n/index.ts`、`README.md`、`README_en.md`：向后兼容保留 `maturity: 'community'`，同时新增 `experimental` 标志与显式 `experimental/unverified`（未真机实测）文案标注。
