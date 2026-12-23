# Delta Specification: spec-engine

## ADDED Requirements

### Requirement: 全仓 `src/` 零运行时循环依赖、常驻架构防漂移守卫与 Release 流水线防争抢加固
遵循既有 `specrule/specs/spec-engine/spec.md` 不变量，全仓 `src/` MUST 保持 0 条运行时循环依赖与 0 条大小写敏感相对导入错误，由零依赖常驻脚本 `scripts/check-cycles.mjs`（`npm run lint:cycles`）在本地与 3-OS CI/Release 门禁强制拦截；全部 12 个核心/适配器/命令薄门面 MUST 保持 `dist/` 运行时导出与 `.d.ts` 完整一致；`hooks/pre-tool-guard.mjs` MUST 与核心引擎共享一致的冲突计划目录与只读存储拦截语义；`scripts/check-file-size.mjs` MUST 保留 800 行硬拦截并输出 700 行软预警；`.github/workflows/release.yml` MUST 在保留三平台（`ubuntu-latest`/`macos-latest`/`windows-latest`）验收底线的前提下，通过 `wait-for-ci`、`concurrency` 与 `workflow_dispatch`（`tag` 输入）彻底消除与 `CI (main)` 同秒争抢 `macos-latest` 导致的 15 分钟排队取消。

#### Scenario [S1]: 零运行时循环依赖与大小写敏感导入常驻守卫（含正向与负向拦截）
- **GIVEN** 全仓 `src/` 已清零全部 9 条历史运行时循环依赖且配置 `scripts/check-cycles.mjs`（`npm run lint:cycles`）
- **WHEN** 在本仓运行 `checkSourceCyclesAndImports(repoRoot)` 及在隔离临时目录构造双文件循环依赖与大小写不匹配导入
- **THEN** 本仓实测返回 `cycles: []` 且 `caseMismatches: []`（退出码 `0`）；负向隔离测试必须返回非零退出码并精准报告循环路径与大小写失配路径。

#### Scenario [S2]: 12 个核心薄门面 `dist/` 运行时导出快照与 `.d.ts` 完整性锁定
- **GIVEN** 已完成 `npm run build` 产出 `dist/` ESM 产物
- **WHEN** 直接通过原生 ESM `import()` 加载全部 12 个模块化门面（含 `git-commits`、`red-receipt`、`probe-runner`、`worktree-manager`、`change-manager`、`traceability`、`review-planner`、`spec-index`、`validator`、`installer`、`verify`、`finish`）
- **THEN** 每个门面的运行时具名导出集合均与契约快照 100% 匹配且对应 `.d.ts` 声明文件均存在。

#### Scenario [S3]: `hooks/pre-tool-guard.mjs` 冲突计划目录与只读存储行为一致性防漂移
- **GIVEN** 隔离仓库启用 `workflow.guardMode: block` 且存在 `specrule/config.yaml`
- **WHEN** 通过子进程分别向 `hooks/pre-tool-guard.mjs` 输入写入 `docs/plans/x.md`、`docs/superplans/y.md`、`openspec/changes/c/proposal.md`、`specrule/.stores/ext/spec.md`、`specrule/stores.lock` 及合法 `specrule/changes/demo/proposal.md` 的工具载荷
- **THEN** 所有与 `auditCompetingPlanDirs` / 只读存储契约匹配的非法写入均被非零退出码拦截，合法 `specrule/changes/` 写入放行（退出码 `0`）。

#### Scenario [S4]: Release 流水线防争抢加固、700 行软预警与 `v0.10.3` 版本元数据同步
- **GIVEN** `.github/workflows/release.yml`、`.github/workflows/ci.yml`、`scripts/check-file-size.mjs` 及版本清单已同步至 `0.10.3`
- **WHEN** 校验工作流配置、`checkFileSizes` 对 720 行文件的软预警行为以及版本锁一致性
- **THEN** `release.yml` 保留三平台 `verify` + `needs: verify` + `wait-for-ci` + `workflow_dispatch` + `concurrency` + `lint:cycles`；`checkFileSizes` 对 720 行文件返回 `ok: true` 且 `warnings.length === 1`；`package.json` 与插件清单一致锁定 `0.10.3` 且 `CHANGELOG.md` 含 `## [0.10.3]`。

### Invariant:
- 全仓 `src/` 运行时循环依赖数与大小写敏感相对导入错误数 MUST 永久为 `0`（由 `npm run lint:cycles` 在 CI 与 Release 中零依赖强制阻断），且 `.github/workflows/release.yml` 防争抢改造 MUST NOT 删减任何三平台（Ubuntu/macOS/Windows）验收门禁。
