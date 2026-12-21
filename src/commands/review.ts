import path from 'node:path';
import type { ReviewerKind, ReviewStageStatus, ReviewTier } from '../types.js';
import { ansi } from '../core/ansi.js';
import { getChangeSummary, recordChangeReview } from '../core/change-manager.js';
import { configExists, loadConfig } from '../core/config.js';
import { SpecRuleError } from '../core/errors.js';
import { toPosixPath, resolveCommandProjectRoot } from '../core/paths.js';
import { renderFlowBanner } from '../core/protocol.js';
import { buildReviewBrief, compareReviewTier, computeReviewPlan } from '../core/review-planner.js';
import { resolveLanguage, t } from '../i18n/index.js';

export interface ReviewCommandOptions {
  plan?: boolean;
  brief?: boolean;
  stage1?: string;
  stage2?: string;
  noStage1?: boolean;
  tier?: string;
  overrideTier?: string;
  reviewer?: string;
  allowDegraded?: boolean;
  notes?: string;
  defer?: string[];
  deferApproved?: boolean;
  adjudicateProbe?: string;
  probeNote?: string;
  json?: boolean;
  lang?: string;
  cwd?: string;
}

function parseStageStatus(raw?: string): ReviewStageStatus | undefined {
  if (!raw) return undefined;
  const normalized = raw.trim().toLowerCase();
  if (normalized === 'pass' || normalized === 'passed' || normalized === 'approved') {
    return 'pass';
  }
  if (normalized === 'fail' || normalized === 'failed' || normalized === 'rejected') {
    return 'fail';
  }
  throw new Error(`Invalid review stage value "${raw}". Use "pass" or "fail".`);
}

function parseTier(raw?: string): ReviewTier | undefined {
  if (!raw) return undefined;
  const normalized = raw.trim().toLowerCase();
  if (normalized === 'light' || normalized === 'standard' || normalized === 'strict') {
    return normalized;
  }
  throw new Error(`Invalid review tier "${raw}". Use "light", "standard", or "strict".`);
}

function parseReviewerKind(raw?: string): ReviewerKind | undefined {
  if (!raw) return undefined;
  const normalized = raw.trim().toLowerCase();
  if (
    normalized === 'subagent' ||
    normalized === 'host' ||
    normalized === 'self-fallback'
  ) {
    return normalized;
  }
  throw new Error(
    `Invalid reviewer kind "${raw}". Use "subagent", "host", or "self-fallback".`
  );
}

export function runReviewCommand(
  changeId: string,
  options: ReviewCommandOptions
): void {
  const projectRoot = resolveCommandProjectRoot(options.cwd);
  const config = loadConfig(projectRoot);
  const lang = resolveLanguage(config.language, options.lang);

  if (!configExists(projectRoot)) {
    console.error(ansi.red(t(lang, 'notInitialized')));
    process.exitCode = 1;
    return;
  }

  try {
    if (options.brief) {
      const brief = buildReviewBrief(projectRoot, changeId, 250);
      if (options.json) {
        console.log(JSON.stringify(brief, null, 2));
        return;
      }
      console.log(`\n${brief.text}\n`);
      return;
    }

    if (options.plan) {
      const plan = computeReviewPlan(projectRoot, changeId);
      if (options.json) {
        console.log(JSON.stringify(plan, null, 2));
        return;
      }

      console.log(`\n${ansi.bold(ansi.cyan(t(lang, 'reviewPlanTitle')))} — ${changeId}\n`);
      console.log(
        `  ${ansi.bold('Tier')}: ${ansi.magenta(plan.computedTier.toUpperCase())}   ${ansi.bold('Mode')}: ${plan.mode}   ${ansi.bold('Execution')}: ${ansi.cyan(plan.recommendedExecution)}   ${ansi.bold('Budget')}: <=${plan.outputBudgetLines} lines`
      );
      console.log(
        `  ${ansi.bold('Floors')}: risk=${plan.riskFloor} | size=${plan.sizeFloor} (${plan.productionFiles.length} prod file(s), ${plan.changedProductionLines} line(s), ${plan.scenarioCount} scenario(s))`
      );
      if (plan.tierReasons.length > 0) {
        console.log(`  ${ansi.bold('Reasons')}:`);
        for (const r of plan.tierReasons) {
          console.log(`    - ${r}`);
        }
      }
      if (plan.productionFiles.length > 0) {
        console.log(`  ${ansi.bold('Production files to inspect')}: ${plan.productionFiles.join(', ')}`);
      }
      if (plan.untrackedFiles.length > 0) {
        console.log(
          `  ${ansi.yellow(`Untracked files (NOT in git diff — MUST inspect directly)`)}: ${plan.untrackedFiles.join(', ')}`
        );
      }
      for (const warn of plan.quickScopeWarnings) {
        console.warn(ansi.yellow(`  ! ${warn}`));
      }
      console.log(`  ${ansi.dim(`Rule: ${plan.noTestRerunDirective}`)}\n`);
      return;
    }

    const stage1 = parseStageStatus(options.stage1);
    const stage2 = parseStageStatus(options.stage2);
    const tier = parseTier(options.tier);
    const reviewer = parseReviewerKind(options.reviewer);

    if (!stage1 && !stage2 && !options.noStage1) {
      throw new Error(
        'Provide --plan (or --plan --brief) to compute review tier, or at least one verdict: --stage1 <pass|fail> and/or --stage2 <pass|fail>.'
      );
    }

    // Fail-closed non-TTY lock: autonomous agents MUST NOT self-approve deferred items
    if (options.deferApproved) {
      const hasHumanEnv = process.env.SPECRULE_HUMAN_APPROVAL === '1';
      if (!process.stdin.isTTY && !hasHumanEnv) {
        throw new SpecRuleError(
          'REVIEW_DEFER_APPROVAL_REQUIRED',
          'REVIEW_DEFER_APPROVAL_REQUIRED: --defer-approved requires explicit human confirmation in an interactive terminal and cannot be self-approved in non-interactive agent sessions.'
        );
      }
    }

    // Fail-closed non-TTY lock (ZERO env-var bypass!): autonomous agents MUST NOT self-downgrade
    // strict-tier changes via --override-tier, self-waive probes via --allow-degraded, or
    // self-adjudicate failing strict probes as spec-gap without interactive human confirmation.
    if (
      !process.stdin.isTTY &&
      (options.overrideTier?.trim() || options.allowDegraded || options.adjudicateProbe === 'spec-gap')
    ) {
      const prePlan = computeReviewPlan(projectRoot, changeId);
      if (prePlan.computedTier === 'strict') {
        if (options.overrideTier?.trim() && tier && compareReviewTier(tier, 'strict') < 0) {
          throw new SpecRuleError(
            'REVIEW_TIER_DOWNGRADE',
            `REVIEW_TIER_DOWNGRADE: Downgrading strict-tier change "${changeId}" via --override-tier requires explicit human confirmation in an interactive terminal and cannot be self-approved in non-interactive agent sessions.`
          );
        }
        if (options.allowDegraded) {
          throw new SpecRuleError(
            'REVIEW_DEGRADED_BLOCKED',
            `REVIEW_DEGRADED_BLOCKED: --allow-degraded on strict-tier change "${changeId}" requires explicit human confirmation in an interactive terminal and cannot be self-approved in non-interactive agent sessions.`
          );
        }
        if (options.adjudicateProbe === 'spec-gap') {
          throw new SpecRuleError(
            'PROBE_EVIDENCE_REQUIRED',
            `PROBE_EVIDENCE_REQUIRED: Adjudicating a failing strict probe via --adjudicate-probe spec-gap requires explicit human confirmation in an interactive terminal and cannot be self-approved in non-interactive agent sessions.`
          );
        }
      }
    }

    const adjudicateProbe =
      options.adjudicateProbe === 'fixed' || options.adjudicateProbe === 'spec-gap'
        ? options.adjudicateProbe
        : undefined;

    const result = recordChangeReview(projectRoot, changeId, {
      stage1,
      stage2,
      noStage1: Boolean(options.noStage1),
      tier,
      overrideTier: options.overrideTier,
      reviewer,
      allowDegraded: Boolean(options.allowDegraded),
      notes: options.notes,
      defer: options.defer,
      deferApproved: options.deferApproved,
      adjudicateProbe,
      probeAdjudicationNote: options.probeNote
    });

    if (options.json) {
      console.log(JSON.stringify(result, null, 2));
      return;
    }

    const s1 = result.review.stage1 ? result.review.stage1.toUpperCase() : 'PENDING';
    const s2 = result.review.stage2 ? result.review.stage2.toUpperCase() : 'PENDING';
    const tierTag = result.review.tier ?? result.computedTier;
    const degradedTag = result.review.degraded
      ? ansi.yellow(' (DEGRADED: single-context)')
      : '';

    console.log(ansi.green(`✔ ${t(lang, 'reviewRecorded')} — ${changeId}`) + degradedTag);
    console.log(`  Tier: ${tierTag} (computed: ${result.computedTier}) | Reviewer: ${result.review.reviewer ?? 'subagent'}`);
    console.log(`  Stage 1 (Spec Compliance): ${s1}`);
    console.log(`  Stage 2 (Code Quality):    ${s2}`);
    if (result.review.deferred && result.review.deferred.length > 0) {
      console.log(
        `  Deferred (${result.review.deferred.length}, ${result.review.deferApproved ? 'APPROVED' : 'UNAPPROVED'}): ${result.review.deferred.join(' | ')}`
      );
    }
    for (const warn of result.warnings) {
      console.warn(ansi.yellow(`  ! ${warn}`));
    }
    console.log(
      `  ${ansi.dim(`Code FP: ${result.review.fingerprint ?? 'n/a'} | Artifacts FP: ${result.review.artifactsFingerprint ?? 'n/a'} | Evidence: ${toPosixPath(path.relative(projectRoot, result.evidencePath))}`)}`
    );
    if (config.workflow.autoPromptFlow) {
      try {
        const summary = getChangeSummary(projectRoot, changeId);
        console.log(`\n${renderFlowBanner(summary, lang)}\n`);
      } catch {
        // Non-fatal banner
      }
    }
  } catch (err) {
    console.error(ansi.red(err instanceof Error ? err.message : String(err)));
    process.exitCode = 1;
  }
}
