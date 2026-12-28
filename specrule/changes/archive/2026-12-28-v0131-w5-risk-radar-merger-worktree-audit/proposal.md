# 变更提案：波次五暗角治理（去注释风险分级、雷达防越界降噪、无损增量合并、写集归一化、doctor语义拦截与探针防作弊）

- **变更 ID**: `v0131-w5-risk-radar-merger-worktree-audit` | **模式**: `full`
- **范围（Delta）**：闭环修复 Wave 4 Track 4B 与 Wave 5 Track 5A 实证的 6 类 HIGH 级真实引擎缺陷：
  1. 风险分级器注释误升 STRICT（`plan-engine.ts`/`risk-rules.ts`/`workspace-diff.ts` 安全去注释 + diff hunk 截断未配对块注释/字符串 fail-closed）；
  2. 活规范雷达与护栏展示（`matcher.ts`/`helpers.ts`/`spec-guardrails.ts`/`spec-guardrails-migration.ts` 禁止符号扫描跟进软链读仓外、编程语言关键字词边界防噪音、`darwin` scope 大小写、显式目标下局部护栏过滤与正则空白原样展示）；
  3. 增量合并器（`delta-merger.ts` 围栏不变量去重不截断、CommonMark 缩进代码块感知剥离列表内临时契约指令、`win32/darwin` 护栏去重大小写对齐）；
  4. 并行工作树写集（`globs-slices.ts` `normalizeGlob` 折叠 `..`/`//`、目录与文件包含碰撞、多 `[files:]` 采集并屏蔽反引号行内代码诱饵）；
  5. `doctor --fix`（`doctor-fix.ts` 拦截语义 `configErrors` 并拒绝穿写软链适配器/技能目录）；
  6. 探针静态审计（`static-audit.ts` 堵死 `npm test # .probes` 注释复用、强制每条用例至少 1 断言、严格拦截未知字母数字场景标签 `[S1a]`、多段块注释行计数及 `.probes/` 内部软链/Junction 逃逸）。
- **不做**：不放宽现有安全底线与既有 102 套件契约；保持 0 软告警（<700 行）与 0 循环依赖。
