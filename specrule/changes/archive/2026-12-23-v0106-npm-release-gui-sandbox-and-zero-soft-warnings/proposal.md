# Proposal: v0.10.6 — npm OIDC Publishing Prep, GUI IDE 60s Sandbox Expansion & Zero Soft-Warning Modularization

- **Why**: 落地 v74/v75 圆桌剩余收口项：打通 npm 官方包 `specrule` 的 OIDC Trusted Publishing / `NPM_TOKEN` 双通道自动发布与 tarball 内容防泄漏守卫；将 60 秒 GUI IDE Level-2 实测沙箱扩展至 `copilot`/`qoder`/`lingma`；拆分最后 5 个 `>= 700` 行源码文件实现全仓 `src/` 零软预算告警。
- **Scope**:
  1. `package.json` 新增 `publishConfig`；`.github/workflows/release.yml` 增加 npm tarball 内容校验与 OIDC (`NPM_OIDC_ENABLED`) + `NPM_TOKEN` 幂等发布；新增 `docs/publishing-npm.md`（不提前夸大 `README` 主安装入口）。
  2. `scripts/prepare-ide-level2-sandbox.mjs` 扩展支持 `copilot` / `qoder` / `lingma`（未实测客户端在 `registry.ts` 保持诚实 `community`）。
  3. 零行为变更拆分 `jvm-probe.ts`、`diff-audit.ts`、`spec-parser.ts`、`csharp-lexer.ts`、`test-counter.ts` 至 `< 700` 行（0 循环依赖、0 导出破坏、0 软告警）。
- **Constraints**: 永久 `0.n.x` 版本纪律；遵循既有 `spec-engine` / `tool-adapters` 不变量，严禁伪造 GUI 验证证据。
