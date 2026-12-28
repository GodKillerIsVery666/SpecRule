# tdd-verification 增量规范（Delta Spec）

> 增量引用模式：仅记录相对 `specrule/specs/tdd-verification/spec.md` 的新增/修改条款与场景。

## ADDED Requirements

### Requirement: ESM 无分号导出变量边界精确识别（W3-A1）
`extractExportedVarDeclNames` 在遇到顶层（非括号内）换行且上一 token 非续行运算符时必须终止当前 `export const/let/var` 语句，防止将下一行未导出声明误判为已导出，同时完整保留合法多行逗号导出与续行表达式。

#### Scenario [S1]: 无分号模块后续未导出变量不被误判为已导出
- **WHEN** 模块源码包含 `export const a = 1\nconst b = 2, realMissing = 3` 且测试静态导入 `realMissing`
- **THEN** `matchesAnyStaticEsmImportBinding` 确认 `realMissing` 尚未导出并返回 `true`；同时合法多行导出 `export const a =\n  1,\n  b = 2` 仍准确识别 `a` 与 `b` 为已导出

### Requirement: RED→GREEN 新增 JS/TS 测试块的嵌套解构、容器原地变异与属性删除防线（W3-A2）
`collectDeclaredNamesFromPattern` 必须解包圆括号并按深度-0 `:` 与 `=` 拆分对象属性键值与默认值，阻断 `({ a: ({ b: shared }) } = obj)`、`([shared] = [0])` 与 `({ [cond ? 1 : 2]: shared } = obj)` 绕过；`verifyRedReceiptAtGreen` 必须拦截新增 JS/TS 测试块对外部共享符号的容器原地变异调用（`push`/`pop`/`shift`/`unshift`/`splice`/`sort`/`reverse`/`fill`/`copyWithin`/`set`/`add`/`delete`/`clear`）与 `delete <sym>.prop` / `delete <sym>[k]`，且对块内局部遮蔽变量零误杀。

#### Scenario [S2]: 嵌套解构赋值、共享容器原地变异与 delete 属性攻击均被守恒门禁拦下且局部容器操作零误杀
- **WHEN** 新增 JS/TS 测试块尝试 `({ a: ({ b: shared }) } = obj)`、`({ [cond ? 1 : 2]: shared } = obj)`、`SHARED_LIST.splice(0, 99)`、`SHARED_MAP.clear()` 或 `delete SHARED_OBJ.flag`
- **THEN** `findOuterBareMutationInJsBlock` 与 `verifyRedReceiptAtGreen` 全部精准拦截（返回无效）；而测试块内声明的局部数组 `const localArr = []; localArr.push(1)` 与只读方法调用正常放行

### Requirement: 跨进程文件锁损坏锁快速回收与无覆盖安全回滚（W3-A6）
`withFileLock` 必须对已过最小写入窗口（`staleCorruptMinAgeMs`，默认 `min(2000ms, stalePidMinAgeMs)`）的空/损坏 JSON 锁文件执行安全回收，避免单字节损坏锁导致后续等待者在 5s 内集体 `TRUST_LOCK_TIMEOUT`；回收或释放锁校验失败需回滚时严禁使用覆盖式 `renameSync`，必须以独占 `wx` 仅在目标锁不存在时恢复，确保绝不覆盖并发新获取者的活锁。

#### Scenario [S3]: 超过最小写入窗口的损坏锁自动回收且高并发 12 进程零丢失、零误覆盖
- **WHEN** 存在超过 2.5s 的单字节损坏锁 `{`（仍小于 30s `staleHardAgeMs`），或并发进程争抢 `withFileLock`
- **THEN** `withFileLock` 在默认 5s 超时内成功回收损坏锁并执行临界区；且锁释放/回收路径不存在覆盖式 `renameSync` 回滚

### Requirement: C# 条件编译死分支掩码、Rust 假参数化拦截与永真负向断言防绕过（W3-A3/A4/A5）
`maskCSharpCommentsAndStrings` 必须通过嵌套感知 `#if`/`#elif`/`#else`/`#endif` 栈掩码确定性死分支（`#if false`、`#if !true`、`#if true ... #else`），同时保留未定符号分支（如 `#if DEBUG`）；Rust 参数化检测必须拒绝明显空迭代器（`[]`、`&[]`、`vec![]`、`0..0`、`std::iter::empty()`）并精确统计内联数组/切片/整数范围表行数；Rust `assert!` 负向断言计数必须遵守布尔优先级（`||` 需全部分支为负向，`&&` 任一合取项为负向）。

#### Scenario [S4]: C# `#if false` 死代码被掩码且 Rust 空循环与 `|| true` 永真式均无法绕过计数
- **WHEN** 扫描 C# `#if false\nclass Fake {}\n#endif`、Rust `for _ in [] { assert!(false); }` / `0..0` / `[(1,1),(2,2),(3,3)]`，以及 `assert!(res.is_err() || true)` / `assert!(matches!(x, Err(_)) || true)`
- **THEN** `Fake` 被掩码而 `#if true` 存活分支保留；Rust 空迭代器返回 `hasParameterized=false` / `effectiveCases=0` 而 3 行内联表返回 `effectiveCases=3`；`|| true` 永真式负向计数为 `0` 而 `res.is_err() || other.is_err()` 与 `res.is_err() && ...` 正常计数

### Requirement: Quick 自动升格活规范能力域推断与归档日期去重（W3-B1/B2）
`quick --close` 因命中风险域自动升格为 `full` 时，若改动生产文件唯一命中 1 个本地可写活规范能力域（排除只读 `store:*` 与仅护栏匹配），必须复用该能力域生成 `specs/<capability>/spec.md` 而非生成临时 `<changeId>` 垃圾活规范；`archiveChange` 与 `findArchivedChangeDir` 遇到已带 `YYYY-MM-DD-` 前缀的 `changeId` 时不得重复拼接双日期前缀。

#### Scenario [S5]: Quick 自动升格复用到唯一匹配的活规范能力域且带日期前缀变更不产生双日期归档目录
- **WHEN** 命中已归档 `ledger-core` 活规范的 `src/ledger.mjs` 触发 `quick` 自动升格，且变更 ID 为 `2026-12-28-calc-bonus`
- **THEN** 升格创建的增量规范路径为 `specs/ledger-core/spec.md`（而非 `specs/2026-12-28-calc-bonus/spec.md`），归档目录名为 `2026-12-28-calc-bonus`（而非 `2026-12-28-2026-12-28-calc-bonus`）且 `findArchivedChangeDir` 可准确反查

### Invariant: 跨进程文件锁严禁降级为无锁写或覆盖他人活锁；所有词法/守恒加固必须保持既有 8 语言测试与合法局部重构零误杀。
