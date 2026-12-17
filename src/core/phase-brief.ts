import type { ChangePhase, ChangeSummary, ResolvedLanguage, WorkflowMode } from '../types.js';
import { getChangeSummary, listActiveChangeIds, listLivingSpecs } from './change-manager.js';
import { loadConfig } from './config.js';
import { SpecRuleError } from './errors.js';
import { computeReviewPlan, type ReviewPlan } from './review-planner.js';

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
  if (lang === 'zh-CN') {
    switch (phase) {
      case 'explore':
        return [
          '禁止在本阶段修改生产源码（只读边界探针 `node -e` 不算修改源码）。',
          '1 个并行回合读齐受影响源码与 `specrule/specs/` 活规范；需求明确可走 Fast-Track，但 Bugfix/数值/时间/编码/并发必须先跑 1 次只读探针。',
          '明确声明采用 `full` 或 `quick` 模式与选定方案后进入 Propose。'
        ];
      case 'propose':
        return [
          mode === 'full'
            ? '先 `specrule new <id> --mode full` 并并行读齐相关活规范，再 1 个并行回合写齐 `proposal.md`、`design.md`、`specs/*/spec.md`、`tasks.md`。'
            : 'quick 模式直接按本阶段卡推进（无需展开重读 explore/propose/review 全文 SKILL.md），写精简 `proposal.md` + `tasks.md` 并打印 `QUICK MODE — approval skipped, scope auto-asserted` 直接执行。',
          '`tasks.md` 拆为 4–8 个高内聚 TDD 切片（每切片 ≤1 个测试文件），严禁把 `verify`/`review`/`archive` 写入复选框。',
          '校验与预览分两条独立命令运行（禁止 PowerShell 5.1 不支持的 `&&`）。'
        ];
      case 'execute':
        return [
          '按切片执行严格 TDD：每切片写齐失败测试后跑 1 次局部单测，逐条确认新测试因预期行为失败（RED），再最小实现（GREEN）并重构。',
          '切片内只跑局部单测，禁止每切片跑全量 `specrule verify`；全部切片完成后统一跑 1 次全量 `specrule verify`。',
          '不要手写基线日志进 `evidence.md`（由 `specrule verify` 独占写入）；在切片边界批量勾选 `tasks.md`。'
        ];
      case 'verify':
        return [
          '修改完最后一行代码后运行 1 次 `specrule verify <id>`，获取新鲜代码指纹取证写入 `evidence.md`。',
          '若遇到 exit `124`（`HUNG: IDLE_TIMEOUT`），禁止盲目重试，切入 `specrule-debug` 排查句柄/死锁/交互阻塞；若遇到 exit `3`，请用户运行一次 `--trust`。',
          '修改变更文档（`proposal.md`/`design.md`）不会令代码指纹过期，但改任何源码/测试/配置后必须重跑 `verify`。'
        ];
      case 'review': {
        const tierLine = plan
          ? `CLI 算档：${plan.computedTier.toUpperCase()}（${plan.recommendedExecution}，预算 <=${plan.outputBudgetLines} 行${plan.untrackedFiles.length > 0 ? `，必查 ${plan.untrackedFiles.length} 个未跟踪文件` : ''}）。`
          : '先运行 `specrule review <id> --plan --brief` 获取算档、未跟踪文件与摘要包。';
        return [
          tierLine,
          '违反任一 Scenario、错误输出、精度/持久化/状态机/并发/权限漏洞一律判 `CRITICAL/BLOCKING`；盲审子代理直接接收 `--plan --brief` 内联包，严禁跑 `git`/测试命令，硬限 `<=2` 轮工具调用。',
          '仅 `CRITICAL/BLOCKING` 允许重派盲审（最多 1 次）；无阻断项时将所有 `IMPORTANT` 修改与 spec 同步合并为 1 批 + 仅跑 1 次最终 `verify`，未修项用 `--defer "<item>"`（严禁 Agent 自传 `--defer-approved`）。'
        ];
      }
      case 'archive':
        return [
          '确认 `tasks.md` 100% 勾选、无 `CRITICAL/BLOCKING` 审查遗留、`verify` 指纹新鲜。',
          mode === 'quick'
            ? 'quick 模式执行 `specrule archive <id> --skip-specs` 完成无 `--force` 归档。'
            : '先 `specrule diff <id>` 预览主规范合并变化，再执行 `specrule archive <id>` 原子合并并归档（长周期可先 `specrule sync <id>`）。',
          '归档后运行 `specrule validate --all` 确认主规范库整体健康。'
        ];
    }
  }

  switch (phase) {
    case 'explore':
      return [
        'Do NOT modify production files during Explore (read-only `node -e` boundary probes are allowed).',
        'Parallel-read affected code and `specrule/specs/` in 1 batch; Fast-Track allowed for clear specs, but bugfixes & numeric/date/encoding/concurrency still require 1 read-only probe.',
        'Declare mode (`full` or `quick`) and chosen approach before entering Propose.'
      ];
    case 'propose':
      return [
        mode === 'full'
          ? 'Run `specrule new <id> --mode full` and read touched living specs first, then write `proposal.md`, `design.md`, `specs/*/spec.md`, `tasks.md` in 1 parallel batch.'
          : 'Quick mode: stay self-contained on this Phase Card (no need to open full explore/propose/review SKILL.md); write concise `proposal.md` + `tasks.md`, log `QUICK MODE — approval skipped, scope auto-asserted`, and execute.',
        'Structure `tasks.md` as 4–8 cohesive TDD slices (<=1 test file/slice); NEVER put `verify`/`review`/`archive` checkboxes in `tasks.md`.',
        'Run `specrule validate <id> --strict` and `specrule diff <id>` as separate cross-shell commands (no `&&`).'
      ];
    case 'execute':
      return [
        'Run slice-batched strict TDD: write failing slice tests, run targeted test once verifying each test fails for the expected reason (RED), then implement minimal GREEN + REFACTOR.',
        'Run ONLY targeted unit tests inside slices; run full `specrule verify <id>` ONCE after all slices finish.',
        'Never hand-write logs into `evidence.md`; update `tasks.md` checkboxes at slice boundaries.'
      ];
    case 'verify':
      return [
        'Run `specrule verify <id>` once after final edits to record fresh code-fingerprinted proof in `evidence.md`.',
        'On exit `124` (`HUNG: IDLE_TIMEOUT`), diagnose via `specrule-debug` (do not blindly retry); on exit `3`, ask user to authorize once via `--trust`.',
        'Editing change docs does not stale code verification, but any code/test/config edit requires re-running `verify`.'
      ];
    case 'review': {
      const tierLine = plan
        ? `CLI Tier: ${plan.computedTier.toUpperCase()} (${plan.recommendedExecution}, budget <=${plan.outputBudgetLines} lines${plan.untrackedFiles.length > 0 ? `, inspect ${plan.untrackedFiles.length} untracked file(s)` : ''}).`
        : 'Run `specrule review <id> --plan --brief` first to get tier, untracked files, and bounded brief.';
      return [
        tierLine,
        'Objective BLOCKING line: any violated Scenario, wrong output, precision/persistence/state-machine/concurrency/permission bug MUST be CRITICAL/BLOCKING; feed `--plan --brief` inline to reviewers, ban git/test commands, cap <=2 tool turns.',
        'Max 1 blind re-review for BLOCKING only. Batch ALL IMPORTANT code edits + spec sync into 1 edit batch + 1 final `verify` (NO extra subagent); record deferred items via `--defer "<item>"` (NEVER pass `--defer-approved` autonomously).'
      ];
    }
    case 'archive':
      return [
        'Confirm tasks 100% done, zero CRITICAL/BLOCKING findings, and fresh passing `verify` fingerprint.',
        mode === 'quick'
          ? 'Archive quick change via `specrule archive <id> --skip-specs` (no `--force` needed).'
          : 'Preview via `specrule diff <id>`, then run `specrule archive <id>` to atomically merge into living specs.',
        'Run `specrule validate --all` after archive to verify the entire living spec library.'
      ];
  }
}

/**
 * Builds a single-screen Phase Card (`<= 30` lines) tailored to the active change's exact phase
 * so AI agents (especially high-latency models) get complete phase guidance in 1 CLI call without
 * burning 5–8 turns reading every full `SKILL.md` sequentially.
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
      `specrule new <change-id> --mode ${mode}`,
      'specrule status'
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
  if (summary.artifacts.proposal) filesToReadInBatch.push(`${baseChange}/proposal.md`);
  if (summary.artifacts.design) filesToReadInBatch.push(`${baseChange}/design.md`);
  for (const cap of summary.artifacts.deltaSpecs) {
    filesToReadInBatch.push(`${baseChange}/specs/${cap}/spec.md`);
  }
  if (summary.artifacts.tasks) filesToReadInBatch.push(`${baseChange}/tasks.md`);
  if (summary.phase === 'review' && summary.artifacts.evidence) {
    filesToReadInBatch.push(`${baseChange}/evidence.md`);
  }

  const guardrails = getPhaseGuardrails(summary.phase, summary.mode, lang, reviewPlan);
  const nextCommands = buildNextCommands(summary, reviewPlan);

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
  plan: ReviewPlan | null
): string[] {
  const id = summary.id;
  switch (summary.phase) {
    case 'propose':
      return [`specrule validate ${id} --strict`, `specrule diff ${id}`];
    case 'execute':
      return [`specrule verify ${id}`];
    case 'verify':
      return [`specrule verify ${id}`];
    case 'review':
      if (summary.mode === 'quick' && (!plan || plan.computedTier === 'light')) {
        return [
          `specrule review ${id} --tier light --no-stage1 --stage2 pass --reviewer host --notes "<summary>"`
        ];
      }
      return [
        `specrule review ${id} --plan --brief`,
        `specrule review ${id} --stage1 pass --stage2 pass --tier ${plan?.computedTier ?? 'standard'} --notes "<summary>"`
      ];
    case 'archive':
      return summary.mode === 'quick'
        ? [`specrule archive ${id} --skip-specs`, 'specrule validate --all']
        : [`specrule diff ${id}`, `specrule archive ${id}`, 'specrule validate --all'];
    default:
      return [`specrule status ${id}`];
  }
}

function formatCompactList(items: string[], maxItems = 12): string {
  if (items.length <= maxItems) return items.join(', ');
  return `${items.slice(0, maxItems).join(', ')} (+${items.length - maxItems} more)`;
}

function formatPhaseCardText(
  card: Omit<PhaseBriefCard, 'renderedText'>
): string {
  const isZh = card.language === 'zh-CN';
  const titleLine = card.summary
    ? isZh
      ? `[SpecRule 单屏阶段卡] ${card.changeId} (${card.mode}) | 阶段: ${card.phase.toUpperCase()} | 任务: ${card.summary.tasks.completed}/${card.summary.tasks.total} | Verify: ${card.summary.evidenceStatus} | Review: ${card.summary.reviewPassed ? 'PASS' : 'pending'}`
      : `[SpecRule Phase Card] ${card.changeId} (${card.mode}) | Phase: ${card.phase.toUpperCase()} | Tasks: ${card.summary.tasks.completed}/${card.summary.tasks.total} | Verify: ${card.summary.evidenceStatus} | Review: ${card.summary.reviewPassed ? 'PASS' : 'pending'}`
    : isZh
      ? `[SpecRule 单屏阶段卡] 无活跃变更 | 阶段: EXPLORE | 默认模式: ${card.mode}`
      : `[SpecRule Phase Card] No active change | Phase: EXPLORE | Default mode: ${card.mode}`;

  const lines: string[] = [titleLine];

  if (card.filesToReadInBatch.length > 0) {
    lines.push(
      `${isZh ? '并行一次读取' : 'Parallel read batch'}: ${formatCompactList(card.filesToReadInBatch)}`
    );
  }
  if (card.livingSpecPaths.length > 0) {
    lines.push(
      `${isZh ? '已有主规范' : 'Living specs'}: ${formatCompactList(card.livingSpecPaths)}`
    );
  }
  if (card.reviewPlan && card.reviewPlan.untrackedFiles.length > 0) {
    lines.push(
      `${isZh ? '未跟踪文件（必审）' : 'Untracked files (MUST inspect)'}: ${formatCompactList(card.reviewPlan.untrackedFiles)}`
    );
  }

  lines.push(isZh ? '本阶段铁律:' : 'Phase Iron Laws:');
  for (const rule of card.guardrails) {
    lines.push(`  - ${rule}`);
  }

  lines.push(`${isZh ? '下一步命令' : 'Next commands'}:`);
  for (const cmd of card.nextCommands) {
    lines.push(`  $ ${cmd}`);
  }

  return lines.join('\n');
}
