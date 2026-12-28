# Proposal: v0.13.1 Wave-1 Crucible Fixes (Rust Workspace & Radar Precision)

- **Change ID**: `v0131-w1-rust-ws-and-radar-precision` | **Mode**: `full`
- **In Scope**: 修复 Wave 1 本地养蛊实锤揪出的 3 项高价值真实引擎缺陷：① Rust 虚拟工作区（含 `members = ["crates/*"]` 通配符、`exclude`、TOML 注释/多行字符串及目录名与 `[package] name` 不一致）的受信任 RED 特化与裸文件路径展开；② Rust 探针对合法已声明 crate 内联限定调用（`w1_core::...`）的生产代码识别，以及带 `// specrule-probe-dir: crates/<dir>/tests` 的工作区成员原生 `cargo test -p <pkg> --test <stem>` 盲探针执行；③ 活规范雷达（`querySpecContext`）过滤高频通用文件名/目录停用词与同前缀兄弟能力域冲突，消除规模仓下的 12/12 全量误命中膨胀。
- **Out of Scope**: 不放宽任何软链/仓外逃逸或未声明假 crate 拦截；不改 12 个冻结门面；不新增依赖。
- **Living Specs**: 增量归属 `specrule/specs/probe-runners/spec.md`，严守零软链逃逸与既有 98 套件零回归。
