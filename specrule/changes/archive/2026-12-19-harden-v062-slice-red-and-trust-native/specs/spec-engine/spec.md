## MODIFIED Requirements

### Requirement: Lightweight Polyglot Probe Mounting and Python unittest Fallback
`specrule probe` SHALL automatically fall back to Python's stdlib `unittest` using an `importlib.util.spec_from_file_location` loader (`python -B -c ... -- <abs-paths>`, registering unique `sr_probe_<i>` module names in `sys.modules`, `shell: false`, zero `__pycache__`) when running `.py` probes without `pytest` or when `verification.testCommand` prefers `unittest`, supporting valid `.py` probe filenames containing dots or hyphens and returning exit code `5` on 0 discovered tests and `2` on syntax/load errors. Static probe tag audits SHALL tokenize identifier words across snake_case and CamelCase so `test_Invariant_*`, `TestInvariant*`, and declared `test_s1_*` match while still failing closed (`PROBE_TAG_UNSPECIFIED`) on `invariants`, `InvariantX`, untagged cases, or undeclared `[S99]` tags. CLI probe guidance SHALL emit language-appropriate probe filenames via `probeFileHint`. For multi-slice worktree execution, `recordRedReceipt` SHALL identify registered slice worktrees by comparing the canonical `realpathSync.native` of the current linked worktree top-level against `worktreeSlices[*].worktree` in the primary worktree's `.specrule.yaml` (blocking both named slice branches and detached HEAD inside slice worktrees, including monorepo subdirectories, while never blocking the primary worktree or ordinary developer git worktrees). Command trust keys in `normalizeRepoKey` SHALL canonicalize paths via `fs.realpathSync.native` (lowercasing on `win32` only) so case-insensitive macOS APFS volumes align to true on-disk casing without ever collapsing distinct repositories on case-sensitive volumes.

#### Scenario [H1]: `recordRedReceipt` 通过主工作树 `worktreeSlices` realpath 精确拦阻切片工作树（含 detached HEAD 与 Monorepo 子目录），同时对主工作树和普通开发者工作树零误伤
- **GIVEN** 含已登记切片工作树（`worktree create <id> --slice mod-a`）、切片内 `git checkout --detach` 状态、普通开发者 linked worktree（`feature/dev`）以及主仓库的 Git 仓库
- **WHEN** 分别在切片分支、切片 detached HEAD、普通开发者 worktree 与主仓库调用 `specrule verify <id> --red`
- **THEN** 切片分支与切片 detached HEAD 均 fail-closed 抛出 `RED_RECEIPT_INVALID` 指回主分支；普通开发者 worktree 与主仓库（含任意分支名）均正常允许录制 RED

#### Scenario [H2]: `normalizeRepoKey` 使用 `fs.realpathSync.native` 对齐大小写不敏感卷与符号链接路径，且在大小写敏感卷上严格隔离不同仓库信任键
- **GIVEN** 含混合大小写目录（`MixedCaseRepo`）及其符号链接的仓库，在大小写不敏感卷上以不同大小写访问、在大小写敏感卷上并存大小写不同同名目录
- **WHEN** 调用 `normalizeRepoKey`、`trustVerificationCommands` 与 `isCommandSetTrusted`
- **THEN** 内部调用 `fs.realpathSync.native`；符号链接与真实路径归一为同一信任键；大小写不敏感卷上不同大小写访问命中同一磁盘规范键（非 `win32` 不盲目全小写）；大小写敏感卷上两目录信任键严格分离不碰撞

### Invariant: `recordRedReceipt` 的切片守卫严禁误伤主工作树或普通开发者 git worktree；`normalizeRepoKey` 严禁在 POSIX/macOS 上盲目 `toLowerCase()` 导致大小写敏感卷跨仓信任键碰撞。
