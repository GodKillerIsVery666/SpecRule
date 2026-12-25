import fs from 'node:fs';
import path from 'node:path';
import { ansi } from '../../core/ansi.js';
import { archiveChange, recordChangeReview } from '../../core/change-manager.js';
import { VALID_SPEC_GAP_NOTE_REGEX } from '../../core/change-manager/defer-policy.js';
import type { loadConfig } from '../../core/config.js';
import { toPosixPath } from '../../core/paths.js';
import { buildStrictProbeActionGuidance } from '../../core/probe-runner.js';
import { evaluateFreshProbeReceipt } from '../../core/probe-runner/receipt-store.js';
import { renderArchivedFlowBanner } from '../../core/protocol.js';
import type { verifyRedReceiptAtGreen } from '../../core/red-receipt.js';
import { formatUncoveredSpecWarningsForCli } from '../../core/spec-index/context-and-integrity.js';
import {
  isHostPytestAvailable,
  PYTHON_NO_PYTEST_PROBE_HINT,
  type computeReviewPlan
} from '../../core/review-planner.js';
import type {
  computeDiffToTestAudit,
  scanScenarioTraceability
} from '../../core/traceability.js';
import { readChangeMetadata } from '../../core/validator.js';
import type { verifyChange } from '../../core/verifier.js';
import type { resolveLanguage } from '../../i18n/index.js';
import type { ChangeReviewRecord } from '../../types.js';
import {
  canReuseValidReview,
  mergeReviewNotesMonotonic,
  type FinishCommandOptions
} from './helpers.js';

export interface FinishArchiveContext {
  projectRoot: string;
  changeId: string;
  changeDir: string;
  config: ReturnType<typeof loadConfig>;
  lang: ReturnType<typeof resolveLanguage>;
  options: FinishCommandOptions;
  result: Awaited<ReturnType<typeof verifyChange>>;
  plan: ReturnType<typeof computeReviewPlan>;
  diffAudit: ReturnType<typeof computeDiffToTestAudit>;
  traceability: ReturnType<typeof scanScenarioTraceability>;
  redCheck: ReturnType<typeof verifyRedReceiptAtGreen>;
  uncoveredSpecWarnings: string[];
  relBrief: string;
  waiverRequested: string;
  redWaiverSuffix: string;
  redWaiverNoteTag: string;
  currentArtifactsFp: string;
  persistRedWaiverIfNeeded: () => void;
}

export function finalizeStrictTierFinish(ctx: FinishArchiveContext): void {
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
    redCheck,
    relBrief,
    waiverRequested,
    redWaiverSuffix,
    redWaiverNoteTag,
    currentArtifactsFp,
    persistRedWaiverIfNeeded
  } = ctx;

  const latestMeta = readChangeMetadata(changeDir, changeId);
  const probeEval = evaluateFreshProbeReceipt(
    projectRoot,
    changeDir,
    latestMeta.probe,
    config,
    result.fingerprint
  );
  const probeBaseOk = probeEval.matchesFingerprint;
  const probePassed = probeEval.passed;
  const validSpecGapNote = Boolean(
    latestMeta.probe?.adjudicationNote &&
      VALID_SPEC_GAP_NOTE_REGEX.test(latestMeta.probe.adjudicationNote.trim())
  );
  const evidencePath = path.join(changeDir, 'evidence.md');
  const evidenceHasReviewBlock =
    fs.existsSync(evidencePath) &&
    fs.readFileSync(evidencePath, 'utf8').includes('<!-- SPECRULE:REVIEW:START -->');
  // Require BOTH a prior recorded review matching this fingerprint + evidence block AND a detailed UNSPECIFIED note
  // (preserves post-adjudication spec clarification while blocking hand-edited `.specrule.yaml` without review)
  const hasPriorAdjudicationReview =
    latestMeta.review?.stage1 === 'pass' &&
    latestMeta.review?.stage2 === 'pass' &&
    latestMeta.review?.fingerprint === result.fingerprint &&
    evidenceHasReviewBlock;
  const probeAdjudicatedSpecGap =
    probeBaseOk &&
    latestMeta.probe?.exitCode !== 0 &&
    latestMeta.probe?.adjudication === 'spec-gap' &&
    validSpecGapNote &&
    (Boolean(process.stdin.isTTY) || hasPriorAdjudicationReview);
  const probeReady = probePassed || probeAdjudicatedSpecGap;

  if (!probeReady) {
    const escapeShellDoubleQuoted = (raw: string): string =>
      raw
        .replace(/\\/g, '\\\\')
        .replace(/"/g, '\\"')
        .replace(/`/g, '\\`')
        .replace(/\$/g, '\\$');
    const wrapMdCode = (cmdText: string): string =>
      cmdText.includes('`') ? `\`\` ${cmdText} \`\`` : `\`${cmdText}\``;
    const finishRerunCmd =
      waiverRequested && !redCheck.valid
        ? `specrule finish ${changeId} --allow-no-red "${escapeShellDoubleQuoted(waiverRequested)}"`
        : `specrule finish ${changeId}`;
    const finishRerunMd = wrapMdCode(finishRerunCmd);
    const { nextCmd } = buildStrictProbeActionGuidance({
      projectRoot,
      changeId,
      relBrief,
      productionFiles: plan.productionFiles,
      finishRerunMd
    });
    if (options.json) {
      console.log(
        JSON.stringify(
          {
            ...result,
            finished: false,
            code: 'PROBE_EVIDENCE_REQUIRED',
            strictProbeRequired: true,
            reviewBriefPath: relBrief,
            plan,
            next: nextCmd
          },
          null,
          2
        )
      );
    } else {
      console.log(ansi.green(`\n✔ Verification PASSED — ${changeId} (Tier: STRICT)`));
      console.log(`  Review Brief: ${ansi.cyan(relBrief)}`);
      for (const l of diffAudit.summaryLines) console.log(`  ${ansi.dim(l)}`);
      console.error(
        ansi.yellow(
          probeEval.codeDrifted && latestMeta.probe?.exitCode === 0
            ? `\n! [PROBE_EVIDENCE_REQUIRED] Previous passing probe is stale because code or test files changed afterward (probe FP ${latestMeta.probe.codeFingerprint} != current FP ${result.fingerprint}). Finish adding unit tests BEFORE \`specrule probe ${changeId}\`, or re-run \`specrule probe ${changeId}\`.`
            : probeEval.specDrifted && latestMeta.probe?.exitCode === 0
              ? `\n! [PROBE_EVIDENCE_REQUIRED] Previous passing probe is stale because change specs changed afterward (specHash mismatch). Re-run \`specrule probe ${changeId}\`.`
              : latestMeta.probe && !probeEval.receiptSync.ok
                ? `\n! [PROBE_EVIDENCE_REQUIRED] Probe receipt integrity check failed (${probeEval.receiptSync.reason}). Re-run \`specrule probe ${changeId}\`.`
                : `\n! [PROBE_EVIDENCE_REQUIRED] STRICT changes cannot auto-archive without a blind adversarial probe receipt.`
        )
      );
      if (plan.productionFiles.some((f) => f.toLowerCase().endsWith('.py')) && !isHostPytestAvailable()) {
        console.error(ansi.yellow(`  ${PYTHON_NO_PYTEST_PROBE_HINT}`));
      }
      console.log(`  ${ansi.cyan('Next')}: ${nextCmd}\n`);
    }
    process.exitCode = 2;
    return;
  }

  // Probe passed (or explicitly adjudicated spec-gap) on current fingerprint -> complete strict review + archive cleanly!
  persistRedWaiverIfNeeded();
  const canReuseStrict = canReuseValidReview(
    latestMeta.review,
    result.fingerprint,
    currentArtifactsFp,
    'strict',
    true
  );
  let effectiveStrictReview: ChangeReviewRecord;
  const strictAppendParts = [options.notes?.trim(), redWaiverNoteTag].filter(Boolean).join(' | ');
  if (canReuseStrict && !strictAppendParts) {
    effectiveStrictReview = latestMeta.review!;
  } else {
    const defaultStrictNotes = `${probeAdjudicatedSpecGap ? `Verified STRICT change (probe spec-gap adjudicated: ${latestMeta.probe!.adjudicationNote})` : `Verified STRICT change (${plan.productionFiles.length} prod file(s), probe ${latestMeta.probe!.caseCount} cases / ${latestMeta.probe!.assertionCount} assertions PASS)`}.${redWaiverSuffix}`;
    const strictNotes = canReuseStrict
      ? mergeReviewNotesMonotonic(latestMeta.review!.notes, strictAppendParts)
      : options.notes?.trim()
        ? mergeReviewNotesMonotonic(options.notes.trim(), redWaiverNoteTag)
        : defaultStrictNotes;
    const rev = recordChangeReview(projectRoot, changeId, {
      stage1: 'pass',
      stage2: 'pass',
      tier: 'strict',
      reviewer: 'subagent',
      notes: strictNotes,
      ...(canReuseStrict && latestMeta.review?.overrideReason?.trim()
        ? { overrideTier: latestMeta.review.overrideReason.trim() }
        : {}),
      ...(canReuseStrict && latestMeta.review?.degraded ? { allowDegraded: true } : {}),
      ...(canReuseStrict && latestMeta.review?.deferred?.length
        ? {
            defer: latestMeta.review.deferred,
            deferApproved: latestMeta.review.deferApproved
          }
        : {}),
      ...(probeAdjudicatedSpecGap
        ? {
            adjudicateProbe: 'spec-gap' as const,
            probeAdjudicationNote: latestMeta.probe!.adjudicationNote
          }
        : {})
    });
    effectiveStrictReview = rev.review;
  }
  const arch = archiveChange(projectRoot, changeId);
  const relArch = toPosixPath(path.relative(projectRoot, arch.archiveDir));
  if (options.json) {
    console.log(
      JSON.stringify(
        {
          ...result,
          finished: true,
          reviewReused: canReuseStrict,
          review: effectiveStrictReview,
          archiveDir: relArch
        },
        null,
        2
      )
    );
  } else {
    console.log(ansi.green(`\n✔ Verified, STRICT-reviewed (probe verified), and archived "${changeId}" -> ${relArch}`));
    if (!config.verification.testCommand?.trim() && options.test?.trim()) {
      console.log(
        ansi.dim(
          `  Tip: Persist \`verification.testCommand: ${JSON.stringify(options.test.trim())}\` in specrule/config.yaml so future runs don't need \`--test\`.`
        )
      );
    }
    if (config.workflow.autoPromptFlow) {
      console.log(`\n${renderArchivedFlowBanner(changeId, 'full', lang, relArch)}\n`);
    }
  }
}

export function finalizeStandardTierFinish(ctx: FinishArchiveContext): void {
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
    redWaiverSuffix,
    redWaiverNoteTag,
    currentArtifactsFp,
    persistRedWaiverIfNeeded
  } = ctx;

  // Light / Standard with 0 blocking findings -> preserve existing matching passing review, or auto-record host review + archive!
  persistRedWaiverIfNeeded();
  const latestMetaForLight = readChangeMetadata(changeDir, changeId);
  const canReuseLightOrStd = canReuseValidReview(
    latestMetaForLight.review,
    result.fingerprint,
    currentArtifactsFp,
    plan.computedTier,
    false
  );
  let effectiveReview: ChangeReviewRecord;
  let secondPassSkipped = false;
  const lightAppendParts = [options.notes?.trim(), redWaiverNoteTag].filter(Boolean).join(' | ');
  if (canReuseLightOrStd && !lightAppendParts) {
    effectiveReview = latestMetaForLight.review!;
  } else if (canReuseLightOrStd) {
    const mergedNotes = mergeReviewNotesMonotonic(
      latestMetaForLight.review!.notes,
      lightAppendParts
    );
    const rev = recordChangeReview(projectRoot, changeId, {
      stage1: 'pass',
      stage2: 'pass',
      tier: latestMetaForLight.review!.tier ?? plan.computedTier,
      reviewer: latestMetaForLight.review!.reviewer ?? 'host',
      notes: mergedNotes,
      ...(latestMetaForLight.review?.overrideReason?.trim()
        ? { overrideTier: latestMetaForLight.review.overrideReason.trim() }
        : {}),
      ...(latestMetaForLight.review?.degraded ? { allowDegraded: true } : {}),
      ...(latestMetaForLight.review?.deferred?.length
        ? {
            defer: latestMetaForLight.review.deferred,
            deferApproved: latestMetaForLight.review.deferApproved
          }
        : {})
    });
    effectiveReview = rev.review;
  } else {
    secondPassSkipped = true;
    const autoNotes =
      options.notes?.trim()
        ? mergeReviewNotesMonotonic(options.notes.trim(), redWaiverNoteTag)
        : `SECOND_PASS: skipped (0 findings); verified ${plan.productionFiles.length} prod file(s), ${traceability.explicitIds.length} scenario(s) mapped, ${diffAudit.addedTestCases} test(s) added.${redWaiverSuffix}`;
    const rev = recordChangeReview(projectRoot, changeId, {
      stage1: 'pass',
      stage2: 'pass',
      tier: plan.computedTier,
      reviewer: 'host',
      notes: autoNotes
    });
    effectiveReview = rev.review;
  }
  const arch = archiveChange(projectRoot, changeId);
  const relArch = toPosixPath(path.relative(projectRoot, arch.archiveDir));

  if (options.json) {
    console.log(
      JSON.stringify(
        {
          ...result,
          finished: true,
          secondPassSkipped,
          reviewReused: canReuseLightOrStd,
          review: effectiveReview,
          archiveDir: relArch,
          mergedCapabilities: arch.mergedCapabilities.map((m) => m.capability),
          warnings: [...uncoveredSpecWarnings, ...arch.warnings]
        },
        null,
        2
      )
    );
    return;
  }

  const reviewLabel = canReuseLightOrStd
    ? `${(effectiveReview.tier ?? plan.computedTier).toUpperCase()} | existing review preserved`
    : `${plan.computedTier.toUpperCase()} | SECOND_PASS: skipped (0 findings)`;
  console.log(
    ansi.green(
      `\n✔ Verified, reviewed (${reviewLabel}), and archived "${changeId}" -> ${relArch}`
    )
  );
  for (const l of diffAudit.summaryLines) console.log(`  ${ansi.dim(l)}`);
  if (redCheck.present && !redCheck.valid) {
    console.warn(ansi.yellow(`  ! TDD RED Warning: ${redCheck.reason}`));
  }
  for (const w of [...formatUncoveredSpecWarningsForCli(uncoveredSpecWarnings), ...arch.warnings]) {
    console.warn(ansi.yellow(`  ! ${w}`));
  }
  if (!config.verification.testCommand?.trim() && options.test?.trim()) {
    console.log(
      ansi.dim(
        `  Tip: Persist \`verification.testCommand: ${JSON.stringify(options.test.trim())}\` in specrule/config.yaml so future runs don't need \`--test\`.`
      )
    );
  }
  if (config.workflow.autoPromptFlow) {
    console.log(`\n${renderArchivedFlowBanner(changeId, 'full', lang, relArch)}\n`);
  }
}
