import type { ChangePhase, ChangeSummary, ResolvedLanguage, WorkflowMode } from '../types.js';
import { getChangeSummary, listActiveChangeIds, listLivingSpecs } from './change-manager.js';
import { loadConfig } from './config.js';
import { SpecRuleError } from './errors.js';
import { computeWorkspaceFingerprint } from './fingerprint.js';
import { getChangeDir } from './paths.js';
import { evaluateFreshProbeReceipt } from './probe-runner/receipt-store.js';
import { computeReviewPlan, REVIEW_BRIEF_FILE, type ReviewPlan } from './review-planner.js';
import { readChangeMetadata } from './validator.js';

export interface PhaseBriefCard {
  changeId: string | null;
  mode: WorkflowMode;
  phase: ChangePhase;
  language: ResolvedLanguage;
  summary: ChangeSummary | null;
  reviewPlan: ReviewPlan | null;
  filesToReadInBatch: string[];
  livingSpecPaths: string[];
  guardrails: string[];
  nextCommands: string[];
  renderedText: string;
}

function getPhaseGuardrails(
  phase: ChangePhase,
  mode: WorkflowMode,
  lang: ResolvedLanguage,
  plan: ReviewPlan | null,
  strictProbePassed = false,
  stalePassingProbe = false
): string[] {
  if (mode === 'quick') {
    return lang === 'zh-CN'
      ? [
          'quick 极速 SDD+TDD（免 --red、无需读子 SKILL）：填 10 行 `spec.md`（目标 + `[S1]` 正向 + `[S2]` 负向/非法边界 + 实质 `Invariant`）。',
          '写带 `[S1]`/`[S2]` 标签的测试并实现 → 1 步收尾：`specrule finish <id>`（仅硬卡 `[S1]/[S2]` 映射与 `Invariant`，高危自动 exit 4 升 full）。'
        ]
      : [
          'Quick SDD+TDD fast-path (no --red, skip sub-SKILLs): fill 10-line `spec.md` (Goal + `[S1]` happy + `[S2]` negative/boundary + concrete `Invariant`).',
          'Write `[S1]`/`[S2]`-tagged tests & implement → close in 1 step: `specrule finish <id>` (hard-checks `[S1]/[S2]` & `Invariant`, exit 4 on high-risk).'
        ];
  }

  if (lang === 'zh-CN') {
    switch (phase) {
      case 'explore':
        return [
          '先跑 `specrule context` 查已有活规范约束；禁止在本阶段改生产源码（允许只读 `node -e` 探针）。',
          '明确方案与模式后立即 `specrule new <id> --mode full`（或 `quick`）进入下一阶段。'
        ];
      case 'propose':
        return [
          '1 个并行回合写齐极简 `proposal.md`（≤15 行）与 `specs/*/spec.md`（含 `[S1]` 正向 + `[S2]` 负向/边界与 `Invariant`）；`tasks.md` 与 `design.md` 可选。',
          '写完直接进入 TDD：写失败测试 → `specrule verify <id> --red --test "<定向测试命令>"` → 实现 → `specrule finish <id>`。'
        ];
      case 'execute':
        return [
          '模块批处理 TDD：写带 `[S1]`/`[S2]` 标签的失败测试 → `specrule verify <id> --red --test "<定向测试命令>"` → 实现（不削弱断言）→ `specrule finish <id>` 一步验审归档。'
        ];
      case 'verify':
        return [
          stalePassingProbe
            ? '先前的 STRICT 盲探针因代码或测试改动已过期（Code FP 变更），请先重跑验证与 `specrule probe <id>`，再运行 `specrule finish <id>`。'
            : '运行 `specrule finish <id>` 一步完成校验+测试+归档（light/standard 零告警直通；strict 自动停在探针门）。'
        ];
      case 'review': {
        const tierLine = plan
          ? plan.computedTier === 'strict'
            ? strictProbePassed
              ? `STRICT 档：盲探针已在当前代码指纹通过，直接运行 \`specrule finish <id>\` 完成审查并归档（请勿再改代码/测试以免刷新指纹）。`
              : `STRICT 档：派 1 名盲审子代理读 \`.review-brief.md\`+specs（禁读 design/tests），写 1 文件 ≤4 用例 ≤12 断言并跑 \`specrule probe <id>\`（失败即停禁重写）。`
            : `${plan.computedTier.toUpperCase()} 档：无告警直接 \`specrule finish <id>\`；有 finding 时读 \`.review-brief.md\` 修复后再 \`finish\`。`
          : '直接读 `.review-brief.md` 或运行 `specrule finish <id>`。';
        return [tierLine];
      }
      case 'archive':
        return [
          '直接运行 `specrule archive <id>`：自动合并活规范、更新 `spec-index.json`、清理 `.probes/` 并静默完成 `validate --all`。'
        ];
    }
  }

  switch (phase) {
    case 'explore':
      return [
        'Run `specrule context` first if living specs exist; do NOT edit production files during Explore (read-only `node -e` probes allowed).',
        'Pick `full` or `quick` mode and run `specrule new <id> --mode <mode>`.'
      ];
    case 'propose':
      return [
        'Write concise `proposal.md` (<=15 lines) & `specs/*/spec.md` (`[S1]` happy + `[S2]` negative + `Invariant`) in 1 batch (`tasks.md`/`design.md` optional).',
        'Then run TDD: failing tests → `specrule verify <id> --red --test "<targeted test command>"` → implement → `specrule finish <id>`.'
      ];
    case 'execute':
      return [
        'Module-Batched TDD: write `[S1]`/`[S2]`-tagged failing tests → `specrule verify <id> --red --test "<targeted test command>"` → implement → `specrule finish <id>`.'
      ];
    case 'verify':
      return [
        stalePassingProbe
          ? 'Previous passing STRICT probe is stale because code or test files changed (Code FP drifted) — re-verify, re-run `specrule probe <id>`, then `specrule finish <id>`.'
          : 'Run `specrule finish <id>` (1-step verify + auto-review + archive on light/standard; stops at blind probe gate on strict).'
      ];
    case 'review': {
      const tierLine = plan
        ? plan.computedTier === 'strict'
          ? strictProbePassed
            ? 'STRICT tier: blind probe already PASSED on current Code FP — run `specrule finish <id>` directly (avoid extra file/test edits that refresh Code FP).'
            : 'STRICT tier: 1 blind subagent on `.review-brief.md` + `specs/` writes 1 probe file (<=4 cases, <=12 expect) & runs `specrule probe <id>` (stop on FAIL).'
          : `${plan.computedTier.toUpperCase()} tier: run \`specrule finish <id>\` directly when 0 findings, or fix findings in \`.review-brief.md\`.`
        : 'Read `.review-brief.md` or run `specrule finish <id>`.';
      return [tierLine];
    }
    case 'archive':
      return [
        'Run `specrule archive <id>` (auto-merges living specs, updates `spec-index.json`, cleans `.probes/`, and runs `validate --all`).'
      ];
  }
}

/**
 * Builds a razor-compact `<= 12`-line Phase Card tailored to the active change's exact phase
 * so AI agents stay fast without burning turns opening every full `SKILL.md`.
 */
export function buildPhaseBrief(
  projectRoot: string,
  changeId: string | undefined,
  lang: ResolvedLanguage
): PhaseBriefCard {
  const config = loadConfig(projectRoot);
  const livingSpecs = listLivingSpecs(projectRoot);
  const livingSpecPaths = livingSpecs.map(
    (s) => `specrule/specs/${s.capability}/spec.md`
  );

  let resolvedId = changeId;
  if (!resolvedId) {
    const active = listActiveChangeIds(projectRoot);
    if (active.length === 1) {
      resolvedId = active[0];
    } else if (active.length > 1) {
      throw new SpecRuleError(
        'INVALID_CHANGE_ID',
        `Multiple active changes found (${active.join(', ')}). Specify a change ID: \`specrule phase <change-id> --brief\`.`
      );
    }
  }

  if (!resolvedId) {
    const mode = config.defaultMode;
    const guardrails = getPhaseGuardrails('explore', mode, lang, null);
    const nextCommands = [
      ...(livingSpecPaths.length > 0 ? ['specrule context'] : []),
      `specrule new <change-id> --mode ${mode}`
    ];
    const filesToReadInBatch = ['specrule/config.yaml', ...livingSpecPaths];
    const renderedText = formatPhaseCardText({
      changeId: null,
      mode,
      phase: 'explore',
      language: lang,
      summary: null,
      reviewPlan: null,
      filesToReadInBatch,
      livingSpecPaths,
      guardrails,
      nextCommands
    });
    return {
      changeId: null,
      mode,
      phase: 'explore',
      language: lang,
      summary: null,
      reviewPlan: null,
      filesToReadInBatch,
      livingSpecPaths,
      guardrails,
      nextCommands,
      renderedText
    };
  }

  const summary = getChangeSummary(projectRoot, resolvedId);
  const reviewPlan =
    summary.phase === 'review' ? computeReviewPlan(projectRoot, resolvedId) : null;
  let strictProbePassed = false;
  let stalePassingProbe = false;
  if (
    (summary.phase === 'review' && reviewPlan?.computedTier === 'strict') ||
    summary.phase === 'verify'
  ) {
    try {
      const changeDir = getChangeDir(projectRoot, resolvedId);
      const meta = readChangeMetadata(changeDir, resolvedId);
      if (meta.probe) {
        const currentCodeFp = computeWorkspaceFingerprint(projectRoot, {
          extraInputs: config.verification.inputs
        });
        const probeEval = evaluateFreshProbeReceipt(
          projectRoot,
          changeDir,
          meta.probe,
          config,
          currentCodeFp
        );
        strictProbePassed = probeEval.passed;
        stalePassingProbe = meta.probe.exitCode === 0 && (probeEval.codeDrifted || probeEval.specDrifted);
      }
    } catch {
      strictProbePassed = false;
      stalePassingProbe = false;
    }
  }

  const baseChange = `specrule/changes/${resolvedId}`;
  const filesToReadInBatch: string[] = [];
  if (summary.mode === 'full') {
    if (summary.artifacts.proposal) filesToReadInBatch.push(`${baseChange}/proposal.md`);
    if (summary.artifacts.design) filesToReadInBatch.push(`${baseChange}/design.md`);
    for (const cap of summary.artifacts.deltaSpecs) {
      filesToReadInBatch.push(`${baseChange}/specs/${cap}/spec.md`);
    }
    if (summary.artifacts.tasks) filesToReadInBatch.push(`${baseChange}/tasks.md`);
    if (summary.phase === 'review') {
      filesToReadInBatch.push(`${baseChange}/${REVIEW_BRIEF_FILE}`);
    }
  }

  const guardrails = getPhaseGuardrails(
    summary.phase,
    summary.mode,
    lang,
    reviewPlan,
    strictProbePassed,
    stalePassingProbe
  );
  const nextCommands = buildNextCommands(
    summary,
    reviewPlan,
    livingSpecPaths.length > 0,
    strictProbePassed,
    stalePassingProbe
  );

  const renderedText = formatPhaseCardText({
    changeId: resolvedId,
    mode: summary.mode,
    phase: summary.phase,
    language: lang,
    summary,
    reviewPlan,
    filesToReadInBatch,
    livingSpecPaths,
    guardrails,
    nextCommands
  });

  return {
    changeId: resolvedId,
    mode: summary.mode,
    phase: summary.phase,
    language: lang,
    summary,
    reviewPlan,
    filesToReadInBatch,
    livingSpecPaths,
    guardrails,
    nextCommands,
    renderedText
  };
}

function buildNextCommands(
  summary: ChangeSummary,
  plan: ReviewPlan | null,
  _hasLivingSpecs: boolean,
  strictProbePassed = false,
  stalePassingProbe = false
): string[] {
  const id = summary.id;
  if (summary.mode === 'quick') {
    return [`specrule finish ${id}`];
  }
  switch (summary.phase) {
    case 'propose':
      return [`specrule verify ${id} --red --test "<targeted test command>"`, `specrule finish ${id}`];
    case 'execute':
      return [`specrule finish ${id}`];
    case 'verify':
      return stalePassingProbe
        ? [`specrule verify ${id}`, `specrule probe ${id}`, `specrule finish ${id}`]
        : [`specrule finish ${id}`];
    case 'review': {
      const tier = plan?.computedTier ?? 'standard';
      if (tier === 'strict' && !strictProbePassed) {
        return [`specrule probe ${id}`, `specrule finish ${id}`];
      }
      return [`specrule finish ${id}`];
    }
    case 'archive':
      return [`specrule archive ${id}`];
    default:
      return [`specrule status ${id}`];
  }
}

function formatCompactList(items: string[], maxItems = 6): string {
  if (items.length <= maxItems) return items.join(', ');
  return `${items.slice(0, maxItems).join(', ')} (+${items.length - maxItems} more)`;
}

function formatPhaseCardText(
  card: Omit<PhaseBriefCard, 'renderedText'>
): string {
  const isZh = card.language === 'zh-CN';
  const titleLine = card.summary
    ? isZh
      ? `[SpecRule 单屏阶段卡] ${card.changeId} (${card.mode}) | ${card.phase.toUpperCase()} | 任务 ${card.summary.tasks.completed}/${card.summary.tasks.total} | Verify: ${card.summary.evidenceStatus} | Review: ${card.summary.reviewPassed ? 'PASS' : 'pending'}`
      : `[SpecRule Phase Card] ${card.changeId} (${card.mode}) | ${card.phase.toUpperCase()} | Tasks ${card.summary.tasks.completed}/${card.summary.tasks.total} | Verify: ${card.summary.evidenceStatus} | Review: ${card.summary.reviewPassed ? 'PASS' : 'pending'}`
    : isZh
      ? `[SpecRule 单屏阶段卡] EXPLORE | 默认模式: ${card.mode}`
      : `[SpecRule Phase Card] EXPLORE | Default mode: ${card.mode}`;

  const lines: string[] = [titleLine];

  if (card.filesToReadInBatch.length > 0) {
    lines.push(
      `${isZh ? '并行读取' : 'Batch read'}: ${formatCompactList(card.filesToReadInBatch)}`
    );
  }
  if (card.livingSpecPaths.length > 0 && card.mode !== 'quick') {
    lines.push(
      `${isZh ? '活规范' : 'Living specs'}: ${formatCompactList(card.livingSpecPaths)} (run \`specrule context\`)`
    );
  }
  if (card.reviewPlan && card.reviewPlan.untrackedFiles.length > 0) {
    const prodSet = new Set(card.reviewPlan.untrackedProductionFiles);
    const prioritized = [
      ...card.reviewPlan.untrackedProductionFiles,
      ...card.reviewPlan.untrackedFiles.filter((f) => !prodSet.has(f))
    ];
    lines.push(
      `${isZh ? '未跟踪必审' : 'Untracked'}: ${formatCompactList(prioritized)}`
    );
  }

  for (const rule of card.guardrails) {
    lines.push(`- ${rule}`);
  }

  const nextLine = `${isZh ? '下一步' : 'Next'}: ${card.nextCommands.join('  |  ')}`;
  lines.push(nextLine);
  if (lines.length <= 12) return lines.join('\n');
  return [...lines.slice(0, 11), nextLine].join('\n');
}
