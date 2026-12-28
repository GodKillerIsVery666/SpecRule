import fs from 'node:fs';
import path from 'node:path';
import { ansi } from '../../core/ansi.js';
import {
  archiveChange,
  recordChangeReview,
  upgradeChangeMode
} from '../../core/change-manager.js';
import type { loadConfig } from '../../core/config.js';
import { toPosixPath } from '../../core/paths.js';
import { renderArchivedFlowBanner } from '../../core/protocol.js';
import type { verifyRedReceiptAtGreen } from '../../core/red-receipt.js';
import {
  formatUncoveredSpecWarningsForCli,
  querySpecContext
} from '../../core/spec-index/context-and-integrity.js';
import {
  writeReviewBriefFile,
  type computeReviewPlan
} from '../../core/review-planner.js';
import {
  extractInvariantsFromMarkdown,
  type computeDiffToTestAudit,
  type scanScenarioTraceability
} from '../../core/traceability.js';
import type { verifyChange } from '../../core/verifier.js';
import type { resolveLanguage } from '../../i18n/index.js';
import {
  buildAutoQuickNotes,
  printVerifyHeaderAndGates,
  type VerifyCommandOptions
} from './helpers.js';

export interface VerifyClosePhaseContext {
  projectRoot: string;
  changeId: string;
  changeDir: string;
  config: ReturnType<typeof loadConfig>;
  lang: ReturnType<typeof resolveLanguage>;
  options: VerifyCommandOptions;
  result: Awaited<ReturnType<typeof verifyChange>>;
  plan: ReturnType<typeof computeReviewPlan>;
  diffAudit: ReturnType<typeof computeDiffToTestAudit>;
  traceability: ReturnType<typeof scanScenarioTraceability>;
  redCheck: ReturnType<typeof verifyRedReceiptAtGreen>;
  uncoveredSpecWarnings: string[];
  briefExtraLines: string[];
}

export function runVerifyClosePhase(ctx: VerifyClosePhaseContext): void {
  const {
    projectRoot,
    changeId,
    changeDir,
    config,
    lang,
    options,
    result,
    plan,
    diffAudit,
    traceability,
    redCheck,
    uncoveredSpecWarnings,
    briefExtraLines
  } = ctx;

  const mustEscalate =
    plan.riskFloor !== 'light' || plan.forbiddenQuickPathsHit.length > 0;

  if (mustEscalate) {
    let inferredCapability: string | undefined;
    if (plan.productionFiles.length > 0) {
      // Strictly require high-confidence structural match (never hijack an unrelated living spec via weak keyword/symbol substring!)
      const highConfidenceMatchRe = /^(?:exact path|renamed alias|directory prefix|module match)\b/;
      const localMatchedCaps = querySpecContext(projectRoot, plan.productionFiles).matchedSpecs
        .filter(
          (s) =>
            !s.readOnly &&
            !s.capability.startsWith('store:') &&
            highConfidenceMatchRe.test(s.matchReason)
        )
        .map((s) => s.capability);
      if (localMatchedCaps.length === 1) {
        inferredCapability = localMatchedCaps[0];
      }
    }
    const upgrade = upgradeChangeMode(projectRoot, changeId, 'full', {
      lang,
      noTasks: true,
      escalatedFromQuick: true,
      ...(inferredCapability ? { capability: inferredCapability } : {})
    });
    const { briefPath } = writeReviewBriefFile(projectRoot, changeId, {
      extraContextLines: briefExtraLines
    });
    const relBrief = toPosixPath(path.relative(projectRoot, briefPath));
    const createdRelFiles = upgrade.createdFiles.map((f) =>
      toPosixPath(path.relative(projectRoot, f))
    );
    const sanitizedWarnings = plan.quickScopeWarnings.map((w) =>
      w.replace(/[;.]\s*consider upgrading via `specrule mode [^`]+`\./i, '.')
    );

    if (options.json) {
      const reasonSummary = sanitizedWarnings[0] ?? 'High-risk or contract path detected.';
      const createdNote = createdRelFiles.length > 0 ? ` Created: ${createdRelFiles.join(', ')}.` : '';
      const escMessage =
        `QUICK_ESCALATION_REQUIRED: quick --close auto-upgraded "${changeId}" to full ` +
        `(tier: ${plan.computedTier.toUpperCase()}). ${reasonSummary}${createdNote} Review brief: ${relBrief}.`;
      const strictNote =
        plan.computedTier === 'strict'
          ? ` Because tier is STRICT, also run \`specrule probe ${changeId}\` (isolated blind probe) before final closure.`
          : '';
      const escNext =
        `Review migrated delta spec & ${relBrief}; record a failing RED test via ` +
        `specrule_verify({ changeId: "${changeId}", red: true }) (or \`specrule verify ${changeId} --red --test <test-file>\`), ` +
        `then re-run specrule_finish / \`specrule finish ${changeId}\` ` +
        `(if already implemented & green on CLI, you may pass \`--allow-no-red "escalated from quick: <summary>"\`).${strictNote}`;
      console.log(
        JSON.stringify(
          {
            ...result,
            escalated: true,
            code: 'QUICK_ESCALATION_REQUIRED',
            exitCode: 4,
            message: escMessage,
            next: escNext,
            plan,
            upgrade,
            createdFiles: createdRelFiles,
            reviewBriefPath: relBrief,
            uncoveredSpecWarnings
          },
          null,
          2
        )
      );
    } else {
      printVerifyHeaderAndGates(projectRoot, changeId, result, lang);
      console.error(
        ansi.red(
          `\n✖ [QUICK_ESCALATION_REQUIRED] ESCALATE: full — quick --close rejected because change "${changeId}" hit high-risk or forbidden paths.`
        )
      );
      for (const warn of sanitizedWarnings) {
        console.error(ansi.yellow(`  ! ${warn}`));
      }
      console.error(
        ansi.yellow(
          `  Auto-upgraded .specrule.yaml -> mode: full (review tier: ${plan.computedTier.toUpperCase()}, brief written to ${relBrief}).`
        )
      );
      if (createdRelFiles.length > 0) {
        console.error(ansi.dim(`  Migrated/scaffolded: ${createdRelFiles.join(', ')}`));
      }
      console.error(
        ansi.cyan(
          `  Next (1 - Recommended): Review migrated delta spec, add a failing edge-case test and record \`specrule verify ${changeId} --red --test <test-file>\`, then run \`specrule finish ${changeId}\`.`
        )
      );
      console.error(
        ansi.cyan(
          `  Next (2 - Already implemented & green): Run \`specrule finish ${changeId} --allow-no-red "escalated from quick: <verified summary>"\` (strict blind probe & contract gates still apply).\n`
        )
      );
    }
    process.exitCode = 4;
    return;
  }

  // Optional --notes in quick mode: if omitted, auto-generate; if manually provided, check length >= 10 (no filler blacklist)
  const manualNotes = options.notes?.trim() ?? '';
  if (manualNotes.length > 0 && manualNotes.length < 10) {
    const msg =
      'Quick closure `--notes` must be at least 10 characters when provided (or omit `--notes` to auto-generate from [S1]/[S2] & diff).';
    if (options.json) {
      console.log(
        JSON.stringify(
          { ...result, error: { code: 'QUICK_BOUNDARY_CHECK_REQUIRED', message: msg } },
          null,
          2
        )
      );
    } else {
      printVerifyHeaderAndGates(projectRoot, changeId, result, lang);
      console.error(ansi.red(`\n✖ [QUICK_BOUNDARY_CHECK_REQUIRED] ${msg}\n`));
    }
    process.exitCode = 1;
    return;
  }

  // v0.5.1 zero-false-positive hard exit-2 gate for quick --close (2 deterministic rules ONLY, listing ALL gaps in 1 shot):
  // 1. Micro spec.md exists and has a non-placeholder Invariant;
  // 2. Every explicit [S1]/[S2] scenario in micro spec.md is mapped in tests (not unmapped/skipped).
  // Static negative-assertion heuristic is ADVISORY WARNING ONLY (never exit 2!).
  const microSpecPath = path.join(changeDir, 'spec.md');
  const reasons: string[] = [];
  if (!fs.existsSync(microSpecPath)) {
    reasons.push(
      `Missing quick micro spec.md at specrule/changes/${changeId}/spec.md (must define [S1], [S2], and ### Invariant:).`
    );
  } else {
    const microRaw = fs.readFileSync(microSpecPath, 'utf8');
    const invs = extractInvariantsFromMarkdown(microRaw);
    if (invs.length === 0) {
      reasons.push(
        `Quick micro spec.md has an empty or placeholder Invariant (replace the HTML comment on \`### Invariant:\` / \`### 不变量:\` with a concrete constraint).`
      );
    }
  }

  const missingIds = [...traceability.unmappedIds, ...traceability.skippedIds];
  if (traceability.explicitIds.length === 0) {
    reasons.push(
      `Quick micro spec.md must declare at least 1 explicit scenario ID (e.g. \`#### Scenario [S1]: ...\`) and map it in tests.`
    );
  } else if (missingIds.length > 0) {
    reasons.push(
      `Unmapped/skipped micro-spec scenario(s): ${missingIds.join(', ')} (tag tests with [S1]/[S2] or @spec S1).`
    );
  }

  const advisoryWarnings: string[] = [];
  const hasNegativeHeuristicGap =
    (plan.behaviorDomains.includes('parsing-boundary') ||
      plan.behaviorDomains.includes('numeric') ||
      diffAudit.addedThrowOrGuardLines > 0) &&
    diffAudit.addedNegativeAssertions === 0;
  if (hasNegativeHeuristicGap) {
    advisoryWarnings.push(
      `Advisory: detected ${plan.behaviorDomains.join(', ') || 'error-guard'} changes with 0 detected negative/error assertions (non-blocking warning).`
    );
  }

  if (reasons.length > 0) {
    if (options.json) {
      console.log(
        JSON.stringify(
          {
            ...result,
            boundaryCheckRequired: true,
            code: 'QUICK_BOUNDARY_CHECK_REQUIRED',
            exitCode: 2,
            reasons,
            advisoryWarnings,
            failureClassChecklist: plan.failureClassChecklist,
            diffAudit,
            traceability
          },
          null,
          2
        )
      );
    } else {
      printVerifyHeaderAndGates(projectRoot, changeId, result, lang);
      console.error(
        ansi.yellow(
          `\n! [QUICK_BOUNDARY_CHECK_REQUIRED] Fix ALL listed gap(s) in 1 pass (exit 2):`
        )
      );
      for (const r of reasons) {
        console.error(ansi.yellow(`  - ${r}`));
      }
      if (plan.failureClassChecklist.length > 0) {
        console.error(ansi.cyan('  Domain Failure-Class Reminder:'));
        for (const item of plan.failureClassChecklist) {
          console.error(`    * ${item}`);
        }
      }
      console.error(
        ansi.cyan(
          `  Fix: Update spec.md Invariant & tag tests with [S1]/[S2], then re-run \`specrule finish ${changeId}\` (or \`specrule verify ${changeId} --close\`).\n`
        )
      );
    }
    process.exitCode = 2;
    return;
  }

  const resolvedNotes =
    manualNotes || buildAutoQuickNotes(plan, traceability, diffAudit);

  // Clean quick + light -> record light Stage 2 review + archive --skip-specs in one step!
  const reviewRes = recordChangeReview(projectRoot, changeId, {
    noStage1: true,
    stage2: 'pass',
    tier: 'light',
    reviewer: 'host',
    notes: resolvedNotes
  });
  const archiveRes = archiveChange(projectRoot, changeId, { skipSpecs: true });
  const relArch = toPosixPath(path.relative(projectRoot, archiveRes.archiveDir));

  if (options.json) {
    console.log(
      JSON.stringify(
        {
          ...result,
          closed: true,
          review: reviewRes.review,
          archive: {
            archiveDir: relArch,
            skippedSpecs: archiveRes.skippedSpecs,
            warnings: archiveRes.warnings
          },
          diffAudit,
          traceability,
          redCheck: redCheck.present ? redCheck : { skipped: true },
          advisoryWarnings,
          uncoveredSpecWarnings
        },
        null,
        2
      )
    );
    return;
  }

  printVerifyHeaderAndGates(projectRoot, changeId, result, lang);
  for (const line of diffAudit.summaryLines) {
    console.log(`  ${ansi.dim(line)}`);
  }
  for (const w of advisoryWarnings) {
    console.warn(ansi.yellow(`  ! ${w}`));
  }
  for (const w of formatUncoveredSpecWarningsForCli(uncoveredSpecWarnings, { hasReviewBrief: false })) {
    console.warn(ansi.yellow(`  ! ${w}`));
  }
  for (const w of archiveRes.warnings) {
    console.warn(ansi.yellow(`  ! ${w}`));
  }
  console.log(
    ansi.green(
      `\n✔ Verified, light-reviewed, and archived quick change "${changeId}" -> ${relArch}`
    )
  );
  if (config.workflow.autoPromptFlow) {
    console.log(`\n${renderArchivedFlowBanner(changeId, 'quick', lang, relArch)}\n`);
  }
}
