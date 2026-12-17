import type { ChangePhase, ChangeSummary, ResolvedLanguage, WorkflowMode } from '../types.js';
import { getChangeSummary, listActiveChangeIds, listLivingSpecs } from './change-manager.js';
import { loadConfig } from './config.js';
import { SpecRuleError } from './errors.js';
import { computeReviewPlan, REVIEW_BRIEF_FILE, type ReviewPlan } from './review-planner.js';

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
  plan: ReviewPlan | null
): string[] {
  if (mode === 'quick') {
    return lang === 'zh-CN'
      ? [
          'quick 极速通道：禁止展开阅读任何 SKILL.md，无需创建 proposal.md/tasks.md。',
          '直接模块批处理 TDD 写测试并实现；完成后 1 条命令 `verify --close --notes "..."` 一步闭环（命中高风险将自动 exit 4 升级 full）。'
        ]
      : [
          'Quick fast-path: read ZERO SKILL.md files and skip proposal.md/tasks.md.',
          'Implement directly with TDD, then close in 1 command: `verify --close --notes "..."` (risk/forbidden paths auto-escalate to full with exit 4).'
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
          '1 个并行回合写齐 `proposal.md`（含精简 `## 设计`）、`specs/*/spec.md`、`tasks.md`（1–3 个模块 TDD 组）；`design.md` 可选不强制。',
          '严禁把 `verify`/`review`/`archive` 写入 `tasks.md` 复选框；写完跑 1 次 `specrule validate <id> --strict`。'
        ];
      case 'execute':
        return [
          '模块批处理 TDD（1–3 组）：每组一次性写齐失败测试 → 跑 1 次局部单测确认行为 RED → 批量实现 → 跑 1 次确认 GREEN（禁止转绿后删测试）。',
          '全部模块组完成后统一勾选 `tasks.md` 并仅跑 1 次全量 `specrule verify <id>`（不要每组跑全量 verify）。'
        ];
      case 'verify':
        return [
          '最后一次改动后跑 1 次 `specrule verify <id>`，自动写取证并生成 `.review-brief.md`（无需再跑 `--plan --brief`）。',
          '遇到 exit `124` 切入 `specrule-debug`；遇到 exit `3` 请用户 `--trust`。'
        ];
      case 'review': {
        const tierLine = plan
          ? plan.computedTier === 'strict'
            ? `STRICT 档：派 1 名盲审子代理读 \`.review-brief.md\`（禁读 design.md），在 \`.probes/\` 写 2–3 条对抗探针单测（<=60s），严禁重跑全量套。`
            : `${plan.computedTier.toUpperCase()} 档：直接读 \`.review-brief.md\` 本会话完成 Stage 1 + 对抗 \`SECOND-PASS\` 自查（不派子代理）。`
          : '直接读 `.review-brief.md`（已由 verify 生成）执行对应分档审查。';
        return [
          tierLine,
          '仅 `CRITICAL/BLOCKING` 才重审（最多 1 次）；非 strict 档若仅做小修 IMPORTANT（<=2 文件 <=40 行），可用 `verify <id> --refresh-review` 免重审。'
        ];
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
        'Write `proposal.md` (with compact `## Design`), `specs/*/spec.md`, and `tasks.md` (1–3 module TDD groups) in 1 parallel batch (`design.md` is optional).',
        'Never put `verify`/`review`/`archive` checkboxes in `tasks.md`; run `specrule validate <id> --strict` once.'
      ];
    case 'execute':
      return [
        'Module-Batched TDD (1–3 groups): write all failing tests for the group → run targeted test ONCE verifying RED → batch-implement → run ONCE GREEN (never delete tests).',
        'Check off `tasks.md` once groups pass and run full `specrule verify <id>` ONCE at the end.'
      ];
    case 'verify':
      return [
        'Run `specrule verify <id>` once after final edits (records fresh fingerprint AND writes `.review-brief.md` automatically).',
        'On exit `124` switch to `specrule-debug`; on exit `3` ask user to authorize `--trust`.'
      ];
    case 'review': {
      const tierLine = plan
        ? plan.computedTier === 'strict'
          ? 'STRICT tier: dispatch 1 fresh blind subagent on `.review-brief.md` (NO `design.md`) to write & run 2–3 executable probes in `.probes/` (<=60s; do NOT rerun full suite).'
          : `${plan.computedTier.toUpperCase()} tier: read \`.review-brief.md\` and complete Stage 1 + adversarial \`SECOND-PASS\` in-session (NO subagent spawn).`
        : 'Read `.review-brief.md` (written by `verify`) and run tiered review.';
      return [
        tierLine,
        'Re-review ONLY for CRITICAL/BLOCKING (max 1). Non-strict small IMPORTANT fixes (<=2 prod files, <=40 lines) can re-bind once via `verify <id> --refresh-review`.'
      ];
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

  const guardrails = getPhaseGuardrails(summary.phase, summary.mode, lang, reviewPlan);
  const nextCommands = buildNextCommands(summary, reviewPlan, livingSpecPaths.length > 0);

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
  hasLivingSpecs: boolean
): string[] {
  const id = summary.id;
  if (summary.mode === 'quick') {
    return [`specrule verify ${id} --close --notes "<summary>"`];
  }
  switch (summary.phase) {
    case 'propose':
      return [
        ...(hasLivingSpecs ? ['specrule context'] : []),
        `specrule validate ${id} --strict`
      ];
    case 'execute':
    case 'verify':
      return [`specrule verify ${id}`];
    case 'review': {
      const tier = plan?.computedTier ?? 'standard';
      const reviewer = tier === 'strict' ? 'subagent' : 'host';
      return [
        `specrule review ${id} --stage1 pass --stage2 pass --tier ${tier} --reviewer ${reviewer} --notes "<summary>"`
      ];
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

  lines.push(`${isZh ? '下一步' : 'Next'}: ${card.nextCommands.join('  |  ')}`);

  return lines.slice(0, 12).join('\n');
}
