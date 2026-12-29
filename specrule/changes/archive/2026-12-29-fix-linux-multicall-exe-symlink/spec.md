# Quick Spec: fix-linux-multicall-exe-symlink

- **Goal**: `resolveSystemExecutableOutsideRepo` 在校验完 `realpathSync.native(candidate)` 严格位于仓库外后返回 `candidate` 本身而非解引用后的 `candidateReal`，避免 Linux/macOS 多调用软链二进制（如 `cargo -> rustup`、`venv/bin/python`）丢失 `argv[0]`。

#### Scenario [S1]: 仓外多调用软链保留 `argv[0]` 文件名
- **WHEN** 仓外 `PATH` 目录中 `cargo` 软链指向仓外 `rustup`
- **THEN** `resolveSystemExecutableOutsideRepo('cargo', repoDir)` 返回 `.../cargo`

#### Scenario [S2]: 指向仓内的外部软链仍被 fail-closed 拦截
- **WHEN** 仓外 `PATH` 目录中的软链实际指向 `repoDir` 内部文件
- **THEN** `resolveSystemExecutableOutsideRepo` 校验 `candidateReal` 后拒绝并返回 `null`

### Invariant: 严禁放行指向仓库内部的可执行软链，同时绝不破坏多调用软链的 `argv[0]` 分派语义
