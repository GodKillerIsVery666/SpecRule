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
          'quick 极速 SDD+TDD：先填极简 10 行 `spec.md`（目标 + `[S1]` 正向 + `[S2]` 负向/非法边界 + 1 条 `Invariant`），无需展开 SKILL.md 或创建 proposal/tasks。',
          '先写带 `[S1]`/`[S2]` 标签的失败测试（可选 `verify <id> --red`）→ 实现 → 1 条命令 `verify <id> --close --notes "<具体核查的边界>"` 闭环（漏负向测 exit 2 一次，高风险 exit 4 自动升 full）。'
        ]
      : [
          'Quick SDD+TDD fast-path: fill the 10-line micro `spec.md` (Goal + `[S1]` happy + `[S2]` negative/boundary + `Invariant`), skip SKILL.md & proposal/tasks.',
          'Write `[S1]`/`[S2]`-tagged failing tests (optional `verify <id> --red`) → implement → close via `verify <id> --close --notes "<verified boundaries>"` (exit 2 once if negative tests missing, exit 4 on high-risk).'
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
          '1 个并行回合写齐 `proposal.md`（含精简设计）、`specs/*/spec.md`（每需求必含 `[S1]` 正向 + `[S2]` 负向/边界与 `Invariant`）、`tasks.md`（1–3 个模块 TDD 组）；`design.md` 可选。',
          '严禁把 `verify`/`review`/`archive` 写入复选框；写完跑 1 次 `specrule validate <id> --strict`。'
        ];
      case 'execute':
        return [
          '模块批处理 TDD（1–3 组）：写齐带 `[S1]`/`[S2]` 标签的失败测试 → 跑 `specrule verify <id> --red --test "<单测命令>"` 录 RED 回执 → 批量实现（严禁删改 RED 测试块）→ 全绿后跑 1 次 `specrule verify <id>`。',
          '勾选 `tasks.md` 后直接看 `verify` 输出的 Diff-to-Test 透视、Scenario 追溯与历史活规范契约。'
        ];
      case 'verify':
        return [
          '最后一次改动后跑 1 次 `specrule verify <id>`，自动校验 RED→GREEN 守恒、Scenario 追溯、活规范契约测试并生成 `.review-brief.md`。',
          '遇到 exit `124` 切入 `specrule-debug`；遇到 exit `3` 请用户 `--trust`。'
        ];
      case 'review': {
        const tierLine = plan
          ? plan.computedTier === 'strict'
            ? `STRICT 档：派 1 名盲审子代理读 \`.review-brief.md\`（禁读 design.md / tests/），在 \`.probes/\` 写 >=2 条对抗探针并跑 \`specrule probe <id>\` 拿硬回执。`
            : `${plan.computedTier.toUpperCase()} 档：直接读 \`.review-brief.md\`（含 Diff-to-Test 与未映射场景）本会话完成 Stage 1 + 对抗 \`SECOND-PASS\` 自查（无缺口不派子代理）。`
          : '直接读 `.review-brief.md` 执行对应分档审查。';
        return [
          tierLine,
          '仅 `CRITICAL/BLOCKING` 才重审（最多 1 次）；非 strict 小修 IMPORTANT（<=2 文件 <=40 行）可用 `verify <id> --refresh-review`。'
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
        'Write `proposal.md` (compact `## Design`), `specs/*/spec.md` (`[S1]` happy + `[S2]` negative/boundary + `Invariant`), and `tasks.md` (1–3 TDD groups) in 1 batch.',
        'Never put `verify`/`review`/`archive` checkboxes in `tasks.md`; run `specrule validate <id> --strict` once.'
      ];
    case 'execute':
      return [
        'Module-Batched TDD (1–3 groups): write `[S1]`/`[S2]`-tagged failing tests → run `specrule verify <id> --red --test "<cmd>"` → batch-implement (preserve RED blocks) → run `specrule verify <id>` once.',
        'Check off `tasks.md` and inspect Diff-to-Test X-Ray, Scenario traceability, and bound living contracts.'
      ];
    case 'verify':
      return [
        'Run `specrule verify <id>` once (checks RED->GREEN conservation, Scenario traceability, living contracts, and writes `.review-brief.md`).',
        'On exit `124` switch to `specrule-debug`; on exit `3` ask user to authorize `--trust`.'
      ];
    case 'review': {
      const tierLine = plan
        ? plan.computedTier === 'strict'
          ? 'STRICT tier: dispatch 1 fresh blind subagent on `.review-brief.md` (NO `design.md`/`tests/`) to write >=2 probes in `.probes/` & run `specrule probe <id>`.'
          : `${plan.computedTier.toUpperCase()} tier: read \`.review-brief.md\` (Diff-to-Test & unmapped scenarios) and run Stage 1 + adversarial \`SECOND-PASS\` in-session.`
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
