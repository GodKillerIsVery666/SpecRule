# Delta Spec: spec-engine

## ADDED Requirements

### Requirement: Bounded Ancestor Symlink Check for Managed Blocks
`managed-block.ts` 的 `assertNotSymlinkTarget` MUST 仅校验目标文件相对于 `boundaryRoot`（或独立调用时的安全容器根 / Git 仓库根）之下的路径段，绝不因仓库之上的系统软链（如 macOS `/var -> /private/var`、`/tmp`）或用户工作区挂载软链误报失败，同时继续拦截仓库内任意深度的祖先符号链接或 Junction。

#### Scenario [S1]: 放行仓库之上的系统/工作区祖先软链并继续拦截仓库内深层祖先软链
- **GIVEN** 仓库位于符号链接/Junction 祖先目录（模拟 macOS `/var -> /private/var`）之下
- **WHEN** 向该仓库根目录或常规子目录调用 `upsertManagedBlockFile` / `installToolAdapters`
- **THEN** 正常成功写入；而当仓库内部任意深度（如 4 层以上 `a/b/c/d/CLAUDE.md`）存在指向仓外的软链/Junction 时仍然硬拒绝且零外部写入。

### Requirement: Trusted-Base Targeted RED Command Specialization
当仓库配置的 `verification.testCommand` 已在本地信任存储中受信任时，`specrule verify <id> --red --test <scoped>` MUST 允许无 Shell 元字符、无危险标志的安全单文件/单目标裁剪（如 `cargo test --test <ident>`、`npx vitest run <in-repo-test>`、`pytest <in-repo-test>`、`go test ./<pkg>`）免二次 `--trust` 执行且全程以 `shell: false` 防止命令注入；未信任仓库保持严格零信任拒止。

#### Scenario [S2]: 已信任配置命令支持安全定向 RED 裁剪且拦截未信任或注入变体
- **GIVEN** 仓库 `config.yaml` 中 `cargo test` 或 `npx vitest run` 已受信任
- **WHEN** 无 `--trust` 运行 `verify --red --test "cargo test --test quota_tests"` 或 `verify --red --test "npx vitest run tests/discount.test.ts"`
- **THEN** 放行并以 `shell: false` 直接执行；而对未信任仓库、或含 `;`/`&`/`%VAR%`/`--config`/`-e`/越界路径的变体一律以退出码 `3`（`VERIFY_COMMANDS_UNTRUSTED`）硬拦截。

### Requirement: Zero-False-Positive Additive Helper & Suite Tolerance in RED-to-GREEN Conservation
`verifyRedReceiptAtGreen()` MUST 在 100% 保持全部 Y1 篡改拦截能力的前提下，允许 GREEN 阶段在既有 RED 块外部新增纯兄弟辅助函数（JS/TS `function`、Rust `fn`、Go `func`、Python `def`）及不含原 RED 块且无钩子/非 `.skip/.only` 的新增 `describe`/`context`/`suite` 分组。

#### Scenario [S3]: 放行无害新增辅助函数与新 `describe` 分组且继续拦截遮蔽/包裹/钩子篡改
- **GIVEN** 已记录包含原 RED 块的 `.red-receipt.json` 并修改了生产代码
- **WHEN** 在原 RED 块保持完整不变的前提下，于块外新增不冲突的辅助函数（如 Rust `fn make_guard`、TS `function makeItem`）及纯新增 `describe('boundary', ...)` 分组
- **THEN** `verifyRedReceiptAtGreen()` 返回 `valid: true`；而若新增函数名与已导入或原块引用符号重名、包含 `assert.*=` / `before()` / `eval`、或用 `describe.skip` / `if (false)` 包裹原 RED 块，则严格返回 `valid: false`。

### Requirement: Bilingual Quick Micro-Spec Scenario Validation & STRICT Escalation Waiver Continuity
`validateChange()` MUST 准确识别中文 `#### 场景 [S1]:` 与英文 `#### Scenario [S1]:` Quick 微规格标题不再误报 `MISSING_SCENARIO`；`specrule finish` 在 `STRICT` 变更停在 `PROBE_EVIDENCE_REQUIRED` 且携带 `--allow-no-red` 时 MUST 在 `Next:` 提示中回显 `--allow-no-red "<reason>"`。

#### Scenario [S4]: 中文 Quick 微规格零 `MISSING_SCENARIO` 误报
- **GIVEN** `quick` 变更的 `spec.md` 包含 `#### 场景 [S1]: 正常` 与 `#### 场景 [S2]: 异常`
- **WHEN** 运行 `validateChange()`
- **THEN** 零 `MISSING_SCENARIO` 告警；仅当真正缺失场景标题时才发出 `MISSING_SCENARIO`。

#### Scenario [S5]: STRICT `PROBE_EVIDENCE_REQUIRED` 透传 `--allow-no-red` 后续命令提示
- **GIVEN** 从 `quick` 升级到 `full` 且命中 `STRICT` 风险的变更尚未录制 RED 也尚未跑盲探针
- **WHEN** 执行 `specrule finish <id> --allow-no-red "escalated from quick: verified"`
- **THEN** 仍以退出码 `2` 拦截并要求先跑 `specrule probe <id>`（不提前持久化豁免），同时在 `Next:` 提示中完整回显带 `--allow-no-red` 参数的复跑命令。

### Invariant: 零误伤体验优化绝不降低既有安全围栏（零信任拒止、19 项 Y1 防篡改、仓内任意深度软链拦截与 STRICT 探针硬门保持 100% 生效）
