# 变更提案：v0125-deepwater-fixes

## 目标与范围（落实 v104 四模型圆桌全票决议）
修复 Project C 深水区实战（Sprint 7–10）暴露的 6 项确定性缺陷，全部纳入本地 `v0.12.5` 硬化收口：
1. **D1（P0）`git-guard.ts` / `doctor.ts`**：Husky v8/v9 核查 `<core.hooksPath>/pre-commit` 真实非符号链接调度器（POSIX 含执行位）；缺失时返回 `inactive-missing-dispatcher`（`installed: false`）与 `doctor` 告警，绝不假绿报 `active`。
2. **D2（P2）`risk-rules.ts`**：`.husky/` 加入 `NON_PRODUCTION_PATTERNS`（锁定 `review-snapshot.ts` 敏感快照不退化）。
3. **D3（P0/P1）`interactive-tty.ts` + `verify`/`finish`/`init`**：统一 `canPromptInteractive` 要求 `stdin.isTTY && stdout.isTTY`，消除 stdout 管道重定向挂死（`exit 124`）。
4. **D5（P0/P1）`helper-strip.ts`**：声明点级 LHS 掩码（JS/TS `const|let|var`、Rust `let [mut]`、函数签名顶层默认参数）+ Rust 严格逐行 `#[allow(...)]` 白名单，根治双切片辅助函数误杀且保持红队零逃逸。
5. **D6（P1）`risk-rules.ts`**：向 `STRICT_CONTENT_REGEX` 精准补入底层原始 Socket 监听与 Rust 密码学原语，零日常 CRUD 误报税。
6. **D7（P2）`context-and-integrity.ts` + `verify`/`finish`**：CLI 终端将共享目录前缀 `UNCOVERED_SPEC_REQUIREMENT` 折叠为单行摘要指向 `.review-brief.md`，保持 `--json` 与索引语义不变。
