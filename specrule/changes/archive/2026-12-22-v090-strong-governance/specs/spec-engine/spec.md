# spec-engine 增量规范（Delta Spec）

> 增量引用模式：仅记录相对 `specrule/specs/spec-engine/spec.md` 的新增/强化行为，不重复抄录既有规则。

## ADDED Requirements

### Requirement: 完备受信任单文件 RED 特化与裸路径安全展开
`diagnoseTrustedBaseRedSpecialization` MUST 完整支持 `LanguageDriver` 已声明的 `node --test`（含空格/等号 `--test-name-pattern`）、`jest`（仓库 `node_modules/jest` 包边界内）与 `python[3] [-B] -m unittest`（含 `-k` 过滤与 `discover` 基命令特化），并在已授信基命令下安全展开裸仓库内测试文件路径（`--test tests/foo.test.mjs` 等）；`parseSafeTargetedRedCommand` MUST 同步支持空格版 `--test-name-pattern` 并继续在零授信通道阻断 `unittest -k`；所有特化 MUST 走 `shell: false`、规范化 argv 数组直传与原始 `..` / `realpath` 越界拒绝。

#### Scenario [S1]: 合法多语言单文件与裸路径 RED 特化放行与非法注入阻断
- **GIVEN** 仓库已授信 `node --test`、`npx jest`、`python -B -m unittest discover ...`、`cargo test` 或 `go test ./...`
- **WHEN** 用户执行 `--red --test` 传入单文件特化（含空格参数 `--test-name-pattern`、`unittest -k` 或裸相对测试文件路径）或传入 `-e`/`--eval`/`-r`/`--import`/`--loader`/`-c`/`--config`/越界 symlink/shell 元字符
- **THEN** 合法单目标全部返回 `shell: false` 可执行元组，所有注入参数、越界 symlink 与非法目标均 fail-closed 拦截

### Requirement: STRICT 盲探针一次命中精准契约提示
当 `specrule finish` 命中 `STRICT` 阻断并输出 `PROBE_EVIDENCE_REQUIRED` 时，提示文案与 JSON `next` MUST 精确列出本次变更的推荐 `.probes/` 目标文件名（匹配项目 JS/ESM/TS/Python/Go/Rust 后缀）、变更生产文件相对导入路径、规格中提取的 `[S1]`/`[S2]` 场景标签要求以及 `2-4 cases / <=12 assertions / <=150 code lines / NEVER import tests/` 约束，且不得泄露测试代码或实现细节。

#### Scenario [S2]: STRICT 门禁输出精确盲探针契约信息
- **GIVEN** `STRICT` 变更修改 `src/auth/file-guard.mjs` 且规格包含 `[S1]`、`[S2]`
- **WHEN** 未跑盲探针直接执行 `specrule finish <id>`（文本与 `--json` 模式）
- **THEN** 退出码为 `2` 且提示包含 `.probes/` 精确路径、`../../../../src/auth/file-guard.mjs` 相对导入提示、`[S1]`/`[S2]` 标签要求与禁导 `tests/` 规则

### Requirement: 双向作用域活规范机械护栏
`src/core/spec-guardrails.ts`（由 `spec-index.ts` 重导出）MUST 支持 `<!-- specrule-forbid: /regex/flags [in <glob>] | reason -->` 可选路径限定与 `<!-- specrule-require: /regex/flags in <glob> | reason -->` 正向必含契约，同时保持基线防篡改（`FORBID_RULE_TAMPER` / `REQUIRE_RULE_TAMPER`）与 ReDoS/非法作用域拦截（`FORBID_INVALID_RULE` / `REQUIRE_INVALID_RULE`）。

#### Scenario [S3]: 作用域内正向/负向护栏精准拦截且不误伤无关模块、抗注释伪造与抗基线删改
- **GIVEN** 活规范声明 `specrule-forbid: /eval\(/ in src/rules/**` 与 `specrule-require: /ERR_TENANT_REQUIRED/ in src/users/**`
- **WHEN** 变更修改 `src/users/export.mjs` 缺失该错误码或仅写在注释中，或修改无关文件 `src/other/foo.mjs`，或删改基线 `specrule-require` 规则，或声明无作用域/越界/`specrule/**`/`tests/**` 的非法 `specrule-require`
- **THEN** 命中作用域缺失或注释伪造报 `REQUIRE_VIOLATION`，无关模块零误报，删改基线报 `REQUIRE_RULE_TAMPER`，非法作用域或 ReDoS 报 `REQUIRE_INVALID_RULE`

### Invariant: 单文件 RED 特化绝不绕过 `shell: false` 与 `realpath` 仓库边界校验，且活规范双向护栏（`forbid`/`require`）在注释剥离态执行并严禁作用域覆盖 `specrule/` 或测试文件自身。
