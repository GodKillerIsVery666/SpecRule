# 变更提案：v0.6.8 五面红队高危漏洞系统性加固

## 背景与目标
在 `v0.6.7` 发布后的五面红队对抗探测（`Y / Z / AA / AB / AC`）中，暴露出 6 个真实可复现漏洞（3 个 P0 + 3 个 P1），覆盖命令覆盖绕过与未授权执行、TDD RED->GREEN 守恒绕过、适配器符号链接/Junction 逃逸写入、支付域 SQL 风险误降级、配置负值泄漏及工作区指纹软链穿透。

## 变更范围
1. **`src/commands/verify.ts` & `src/commands/finish.ts`（P0-Z1）**：建立集中式命令校验与全链路 Trust Gate（覆盖 CLI `--test`/`--lint`/`--build` 与 `--red --test`）；当 `specrule/config.yaml` 已配置对应验证命令时，非 TTY 下非 RED 的 `verify`/`verify --close`/`finish` 禁止以异源 CLI 命令替换（即使带 `--trust` 亦返回 `VERIFY_OVERRIDE_DENIED`）；合法 `--red --test` 支持同源单测文件安全裁剪。
2. **`src/core/red-receipt.ts` & `src/commands/verify.ts`（P0-Y1）**：多语言 RED->GREEN 守恒升级为“原块规范化前缀严格追加 + 顶层 import/符号遮蔽拦截 + 块尾 hoisting/控制流禁令”，并使 `verify` 与 `finish` 在 RED 失效时零副作用硬失败（不写 `evidence.md` 与 `lastVerifiedFingerprint`）。
3. **`src/adapters/installer.ts`（P0-AA1）**：所有安装/更新/托管块/协议清单写入统一经过 `assertSafeInstallTarget`（逐级 `lstatSync` 禁 symlink/Junction + `realpathSync.native` 仓内边界校验），检测到逃逸即抛 `ADAPTER_SYMLINK_ESCAPE` 零外部写入。
4. **`src/core/review-planner.ts`（P1-Z2b）**：在线性无回溯规则中补齐 SQL DML/DDL 与原始 SQL 执行 API 及插值拼接检测，杜绝支付/账单 SQL 拼接代码经 `PURITY_ESCAPE` 降级为 `standard`。
5. **`src/core/config.ts`（P1-AC4）**：解构清理 `staleDays` 等校验字段并递归剔除 `__proto__`/`constructor`/`prototype`，阻断负值/NaN 与原型污染泄漏。
6. **`src/core/fingerprint.ts` & `src/core/red-receipt.ts`（P1-AC5）**：全链路 `lstatSync` 零跟随符号链接/Junction，仅记录链接目标文本元数据或跳过仓外链接，杜绝外部编辑影响指纹或循环链接崩溃。
