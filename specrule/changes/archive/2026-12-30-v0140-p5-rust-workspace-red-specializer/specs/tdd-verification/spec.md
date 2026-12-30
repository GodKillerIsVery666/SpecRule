# tdd-verification 增量规范（Delta Spec）

## ADDED Requirements

### Requirement: Rust 虚拟工作区免审 RED 专项白名单与只读 `--no-fail-fast`
`specializeRustRed` MUST 在省略 `-p`/`--package` 时通过 `listSafeCargoWorkspaceMembers` 验证位于仓内非软链 Cargo 工作区成员 `tests/<stem>.rs` 或 `tests/<stem>/main.rs` 下的 `--test <stem>` / `--test=<stem>` 目标，并允许 `--` 之前的只读 `--no-fail-fast` 标志（不计入目标数量）；当 `-p`/`--package` 出现（无论在 `--test` 之前或之后）时，MUST 严格限定在该包目录内校验且不得与另一 `-p` 冲突。

#### Scenario [S1]: 虚拟工作区多成员 `--test` 与 `--no-fail-fast` 正向放行
- **GIVEN** 一个无根 `[package]`、含多个非软链成员 crate（`crates/a`、`crates/b`）的 Rust 虚拟工作区，基线命令为 `cargo test`
- **WHEN** 调用 `specializeRustRed` 校验 `cargo test --no-fail-fast --test alpha_tests --test=beta_sub` 与 `cargo test --test alpha_tests -p pkg-a`
- **THEN** 均返回 `matched: true` 且保留原参数透传给仓外系统 `cargo`

#### Scenario [S2]: 软链、排除成员、跨包错配、孤立 `--no-fail-fast` 与非法参数 fail-closed 拦截
- **GIVEN** 同一工作区另含 `exclude` 成员、仓外软链成员、软链 `tests/` 目录与软链测试文件
- **WHEN** 提交 `cargo test --no-fail-fast`（无目标）、`cargo test --test alpha_tests -- --no-fail-fast`、`cargo test --workspace --test alpha_tests`、`cargo test --test excluded_test`、`cargo test --test symlinked_test`、`cargo test --test beta_sub -p pkg-a`、`cargo test -p pkg-a --test beta_sub`、`cargo test -p pkg-a --test alpha_tests -p pkg-b`、`cargo test --test=`
- **THEN** 全部返回 `matched: false`（分别命中 `MISSING_FILTER_TARGET`/`DISALLOWED_FLAG`/`INVALID_TEST_TARGET`），绝不放行越界或软链逃逸

### Invariant: `specializeRustRed` 仅允许仓内非软链成员及非软链 `tests/` 路径；`--no-fail-fast` 永不计作过滤目标且永不在 `--` 后放行；显式 `-p`/`--package` 永不跨包回退。
