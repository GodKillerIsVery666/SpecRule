# 提案：v0.7.0 锚点防绕过、多语言断言与纯 Java 探针、Worktree 生命周期及 sync --stores 修复

## 目标与范围
解决四模型实测（r1）与静态探针实锤暴露的 6 类引擎缺陷：
1. **双锚点基线防绕过**：`specrule new` 写入 `.specrule.yaml`（`baseSha`/`baseTree`）与本地 Git 引用 `refs/specrule/anchors/<id>`；`verify`/`review`/`finish`/护栏扫描统一覆盖 `baseSha..HEAD`（含 `amend`/`rebase` 时的 `baseTree..HEAD` 兜底与空仓空树哈希），发现篡改/失效对象时 fail-closed 报 `BASELINE_TAMPERED`，杜绝变更中途 `git commit` 绕过 `GUARDRAIL_VIOLATION` 与 `STRICT` 评级。
2. **多语言断言与 Java `main()` 守恒**：剥离注释与字符串字面量（含 Rust `r#"..."#` 与 Java 文本块）后再计断言；修复 Rust `.expect(...)` 误计入断言上限；补全无前缀静态 Java/JUnit 断言白名单；允许纯 Java `main()` 仅在末尾追加对新增安全 `test_*` 方法的调用。
3. **纯 Java 语言探测与探针命名**：`detectProjectProbeLang` 覆盖无构建文件纯 Java/多语言仓库；`probeFileHint('java')` 改为 `.probes/SrProbeAdversarialTest.java`。
4. **Worktree 3 处生命周期缺陷**：`--touch` 支持重复传参累加；归档/废弃后仍允许 `worktree remove` 按 `specrule/<id>[-<slice>]` 安全清理；无 `--slice` 的 `worktree status <id>` 汇总输出全部切片。
5. **探针报错去重与 `sync --stores`**：`PROBE_TAG_UNSPECIFIED` 单标签只报一次；`specrule sync --stores` 委托 `syncSpecStores` 同步共享规范库。

## 不变量
见 delta spec 强制不变量：严禁任何锚点篡改、对象缺失、注释/字符串伪造断言或 Java `main()` 跳过篡改绕过门禁。
