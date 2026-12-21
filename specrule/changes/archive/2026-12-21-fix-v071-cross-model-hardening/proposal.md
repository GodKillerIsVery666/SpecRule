# 变更提案：v0.7.1 跨模型实测 4 项真实引擎短板加固

## 动机
4 题 × 3 模型（12 路）拉丁方跨模型交叉实测在 `v0.6.7`–`v0.6.9` 未交叉赛道上实锤暴露了 4 项跨模型共性引擎短板：
1. 普通生产路径（如 `src/orders.mjs`）中的结构化 SQL DML 与多租户鉴权函数声明在 `quick` 模式下保持 `light`，未触发 `exit 4` 升 `full` / `STRICT` 盲探针（3/3 模型全部静默关闭）；
2. Monorepo 子包（`packages/billing`）中 `parseTrustedBaseRedSpecialization` 仅查 `projectRoot/node_modules/vitest`，无法解析提升至 `<gitRepoRoot>/node_modules` 的 Vitest（3/3 模型均触发 `VERIFY_COMMANDS_UNTRUSTED`）；
3. 在 Git 仓内子目录（如 `specrule/changes/<id>/` 或 `src/`）运行 CLI 时报“尚未初始化 SpecRule”，未像 `git` 一样在 Git 根边界内自动定位最近 `specrule/config.yaml`；
4. Rust 负向断言覆盖正则仅匹配裸 `#[should_panic]`，漏计 `#[should_panic(expected = "...")]`、`assert!(*.is_err())`、`.unwrap_err()`、`.expect_err()` 与 `matches!(..., Err(...))`。

## 范围
- `src/core/review-planner.ts`：普通生产路径结构化 SQL DML 升 `standard`、鉴权声明配安全语境升 `standard`、鉴权声明+SQL/租户组合升 `strict`，同时防纯 UI 名称与英文文案误报。
- `src/core/red-receipt.ts`：Git Monorepo 下向上至 `gitCtx.repoRoot` 解析提升的 `node_modules/vitest/vitest.mjs` 并校验 `package.json.name === "vitest"` 与 `canonicalRepoRoot` 严格包含。
- `src/core/paths.ts` 与 `src/commands/*.ts`（除 `init`/`uninstall`/`tools`）：新增 Git 边界内受限向上根解析 `resolveNearestSpecRuleRoot` / `resolveCommandProjectRoot`，上溯时仅向 `stderr` 打印提示不污染 `--json`。
- `src/core/traceability.ts`：补齐 Rust `#[should_panic(...)]` 与测试断言上下文错误检查，排除裸 `if r.is_err()` 与 `assert!(r.is_ok())`。
