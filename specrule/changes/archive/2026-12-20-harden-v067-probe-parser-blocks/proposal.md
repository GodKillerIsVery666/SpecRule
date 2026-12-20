# 变更提案：v0.6.7 探针、审查门禁、围栏解析与托管块全面加固

- **背景**：五面 $0 红队矩阵（S/T/U/V/W）在 `v0.6.6` 实证了 8 项核心引擎绕过与数据损坏缺陷（`probe --cmd` 绕过、`review` STRICT 降级与 `host` 豁免、Markdown 围栏代码块劫持 4 大解析器、`managed-block` 未闭合标记吞用户正文、`session-start` 子目录/同 mtime 失效、`probe --promote` 静默覆盖用户测试、中文 `--defer` 阻断词与 `archive --skip-specs` 绕过），及 `v066` 测试在 Linux CI 因 Python `.pyc` 缓存导致的偶发失败。
- **目标**：按三方圆桌（roundtable-v35）定案逐项修复 8 项引擎安全缺陷与 1 项 CI 测试稳定性问题，保持零新增顶层 CLI 命令、零新增配置字段与既有 172 项契约测试零缩减。
- **影响面**：`src/commands/probe.ts`、`src/core/probe-runner.ts`、`src/commands/review.ts`、`src/core/change-manager.ts`、`src/core/markdown-fence.ts`（新增）、`src/core/spec-parser.ts`、`src/core/delta-merger.ts`、`src/core/traceability.ts`、`src/core/spec-index.ts`、`src/core/validator.ts`、`src/core/managed-block.ts`、`hooks/session-start.mjs`、`tests/v066-hardening.test.ts`、`tests/v067-hardening.test.ts`（新增）。
