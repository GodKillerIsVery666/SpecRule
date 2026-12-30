import fs from 'node:fs';
import path from 'node:path';
import YAML from 'yaml';
import type {
  ChangeReviewRecord,
  ReviewerKind,
  ReviewStage1Status,
  ReviewStageStatus,
  ReviewTier
} from '../../types.js';
import { writeFileAtomically } from '../atomic-fs.js';
import { loadConfig } from '../config.js';
import { SpecRuleError } from '../errors.js';
import { computeArtifactsFingerprint, computeWorkspaceFingerprint } from '../fingerprint.js';
import { CHANGE_META_FILE, getChangeDir, toPosixPath } from '../paths.js';
import { detectProjectProbeLang, probeFileHint } from '../probe-runner.js';
import { evaluateFreshProbeReceipt } from '../probe-runner/receipt-store.js';
import { compareReviewTier, computeReviewPlan, isHostPytestAvailable, PYTHON_NO_PYTEST_PROBE_HINT } from '../review-planner.js';
import { readChangeMetadata } from '../validator.js';
import { isBlockingDeferItem, MAX_UNAPPROVED_DEFERRALS, VALID_SPEC_GAP_NOTE_REGEX } from './defer-policy.js';
import { saveReviewedWorkspaceSnapshot } from './review-snapshot.js';
import type { RecordReviewOptions, RecordReviewResult } from './types.js';

export function hasAnyDeltaSpecFile(changeDir: string): boolean {
  const specsDir = path.join(changeDir, 'specs');
  if (!fs.existsSync(specsDir)) return false;
  const visited = new Set<string>();
  const stack = [specsDir];
  while (stack.length > 0) {
    const cur = stack.pop()!;
    let realCur = cur;
    try {
      realCur = fs.realpathSync(cur);
    } catch {
      // Unresolvable symlink dir -> skip safely
      continue;
    }
    const visitKey = process.platform === 'win32' ? realCur.toLowerCase() : realCur;
    if (visited.has(visitKey)) continue;
    visited.add(visitKey);

    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(cur, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      const fullPath = path.join(cur, entry.name);
      if (entry.isDirectory()) {
        stack.push(fullPath);
      } else if (entry.isFile()) {
        if (entry.name.toLowerCase() === 'spec.md') return true;
      } else if (entry.isSymbolicLink()) {
        try {
          const st = fs.statSync(fullPath);
          if (st.isDirectory()) {
            stack.push(fullPath);
          } else if (st.isFile() && entry.name.toLowerCase() === 'spec.md') {
            return true;
          }
        } catch {
          // Broken symlink named spec.md still counts as delta spec presence (fail closed)
          if (entry.name.toLowerCase() === 'spec.md') return true;
        }
      }
    }
  }
  return false;
}

const REVIEW_BLOCK_START = '<!-- SPECRULE:REVIEW:START -->';
const REVIEW_BLOCK_END = '<!-- SPECRULE:REVIEW:END -->';

export function upsertManagedReviewEvidence(existing: string, blockBody: string): string {
  const managed = `${REVIEW_BLOCK_START}\n${blockBody.trimEnd()}\n${REVIEW_BLOCK_END}\n`;
  const startIdx = existing.indexOf(REVIEW_BLOCK_START);
  const endIdx = existing.indexOf(REVIEW_BLOCK_END);
  if (startIdx !== -1 && endIdx !== -1 && endIdx > startIdx) {
    const before = existing.slice(0, startIdx).trimEnd();
    const after = existing.slice(endIdx + REVIEW_BLOCK_END.length).trimStart();
    return [before, managed.trimEnd(), after].filter(Boolean).join('\n\n') + '\n';
  }
  return `${existing.trimEnd()}\n\n${managed}`;
}

/**
 * Records deterministic Two-Stage Review outcomes (Stage 1 Spec Compliance, Stage 2 Code Quality)
 * into `.specrule.yaml` bound to the current workspace fingerprint, enforcing stage ordering,
 * tier floors, and degraded-host transparency.
 */
export function recordChangeReview(
  projectRoot: string,
  changeId: string,
  options: RecordReviewOptions
): RecordReviewResult {
  const changeDir = getChangeDir(projectRoot, changeId);
  if (!fs.existsSync(changeDir)) {
    throw new SpecRuleError('CHANGE_NOT_FOUND', `Change "${changeId}" not found.`);
  }

  const config = loadConfig(projectRoot);
  const meta = readChangeMetadata(changeDir, changeId);
  const fingerprint = computeWorkspaceFingerprint(projectRoot, {
    extraInputs: config.verification.inputs
  });
  const artifactsFingerprint = computeArtifactsFingerprint(projectRoot, changeId);
  const plan = computeReviewPlan(projectRoot, changeId);
  const now = new Date().toISOString();
  const warnings: string[] = [];

  // Enforce Stage 1 gate rules by mode
  if (options.noStage1) {
    if (meta.mode !== 'quick') {
      throw new SpecRuleError(
        'REVIEW_STAGE1_REQUIRED',
        `REVIEW_STAGE1_REQUIRED: Cannot skip Stage 1 (--no-stage1) on a full-mode change "${changeId}". Full changes require Stage 1 Spec Compliance before Stage 2.`
      );
    }
    if (!options.stage2) {
      throw new SpecRuleError(
        'REVIEW_STAGE1_REQUIRED',
        'REVIEW_STAGE1_REQUIRED: Quick-mode review with --no-stage1 must include --stage2 <pass|fail>.'
      );
    }
    if (options.stage2 === 'pass' && !options.notes?.trim()) {
      throw new SpecRuleError(
        'REVIEW_STAGE1_REQUIRED',
        'REVIEW_STAGE1_REQUIRED: Quick-mode Stage 2 review with --no-stage1 requires --notes "<summary>" for auditability.'
      );
    }
  }

  const sameFpPrev =
    meta.review?.fingerprint === fingerprint &&
    (!meta.review?.artifactsFingerprint ||
      meta.review.artifactsFingerprint === artifactsFingerprint)
      ? meta.review
      : undefined;

  // Structured --defer handling (never regex-scans free-text --notes)
  const rawDeferred =
    options.defer !== undefined
      ? options.defer
      : (sameFpPrev?.deferred ?? []);
  const deferred: string[] = [];
  const seenDefer = new Set<string>();
  for (const item of rawDeferred) {
    const cleaned = item.trim();
    if (!cleaned || seenDefer.has(cleaned)) continue;
    if (isBlockingDeferItem(cleaned)) {
      throw new SpecRuleError(
        'REVIEW_DEFER_BLOCKING',
        `REVIEW_DEFER_BLOCKING: Cannot defer CRITICAL/BLOCKING item "${cleaned}". Fix blocking defects before recording a passing review.`
      );
    }
    seenDefer.add(cleaned);
    deferred.push(cleaned);
  }

  if (options.deferApproved && deferred.length === 0) {
    throw new SpecRuleError(
      'REVIEW_DEFER_APPROVAL_REQUIRED',
      'REVIEW_DEFER_APPROVAL_REQUIRED: --defer-approved requires at least one --defer "<item>" entry.'
    );
  }

  const deferApproved =
    options.deferApproved !== undefined
      ? Boolean(options.deferApproved)
      : options.defer === undefined
        ? Boolean(sameFpPrev?.deferApproved)
        : false;

  if (deferred.length > MAX_UNAPPROVED_DEFERRALS && !deferApproved) {
    throw new SpecRuleError(
      'REVIEW_DEFER_APPROVAL_REQUIRED',
      `REVIEW_DEFER_APPROVAL_REQUIRED: ${deferred.length} deferred review item(s) exceed the unapproved limit (${MAX_UNAPPROVED_DEFERRALS}). Resolve items or ask a human to confirm in an interactive terminal.`
    );
  }
  if (deferred.length > 0 && !deferApproved) {
    warnings.push(
      `Unapproved deferred review item(s) (${deferred.length}): ${deferred.join('; ')}. Human confirmation required before final sign-off.`
    );
  }

  const resolvedStage1: ReviewStage1Status | undefined = options.noStage1
    ? 'skipped'
    : (options.stage1 ?? sameFpPrev?.stage1);

  if (
    meta.mode === 'full' &&
    options.stage2 === 'pass' &&
    resolvedStage1 !== 'pass'
  ) {
    throw new SpecRuleError(
      'REVIEW_STAGE1_REQUIRED',
      `REVIEW_STAGE1_REQUIRED: Full-mode change "${changeId}" cannot record --stage2 pass before Stage 1 passes on the current workspace fingerprint. Pass --stage1 pass first (or together).`
    );
  }

  // Enforce deterministic tier floor
  const effectiveTier: ReviewTier = options.tier ?? plan.computedTier;
  if (plan.riskFloor === 'strict' && options.tier === 'light') {
    throw new SpecRuleError(
      'REVIEW_TIER_DOWNGRADE',
      `REVIEW_TIER_DOWNGRADE: Hard strict risk floor ("${changeId}") cannot be downgraded to "light" even with --override-tier. Complete strict blind probe review, or downgrade at most to "standard" with explicit human confirmation when no local compiled probe runner is available.`
    );
  }
  if (
    options.tier &&
    compareReviewTier(options.tier, plan.computedTier) < 0 &&
    !options.overrideTier?.trim()
  ) {
    throw new SpecRuleError(
      'REVIEW_TIER_DOWNGRADE',
      `REVIEW_TIER_DOWNGRADE: Requested review tier "${options.tier}" is below CLI-computed tier "${plan.computedTier}" (${plan.tierReasons[0] ?? 'scope/risk'}). Pass --override-tier "<reason>" to explicitly justify downgrading.`
    );
  }

  const reviewer: ReviewerKind =
    options.reviewer ?? (effectiveTier === 'strict' ? 'subagent' : 'host');

  if (
    effectiveTier === 'strict' &&
    reviewer !== 'subagent' &&
    !options.allowDegraded
  ) {
    throw new SpecRuleError(
      'REVIEW_DEGRADED_BLOCKED',
      `REVIEW_DEGRADED_BLOCKED: Strict-tier change "${changeId}" requires --reviewer subagent with passing adversarial probe evidence (got --reviewer ${reviewer}).`
    );
  }

  // Strict tier ALWAYS requires a fresh `specrule probe <id>` receipt matching current codeFingerprint
  // and `.probes/receipt.json` consistency (never exempted by `--reviewer host`).
  if (
    effectiveTier === 'strict' &&
    options.stage2 === 'pass' &&
    !options.allowDegraded
  ) {
    const probe = meta.probe;
    const probeEval = evaluateFreshProbeReceipt(
      projectRoot,
      changeDir,
      probe,
      config,
      fingerprint
    );
    const { receiptSync, matchesFingerprint: probeMatchesFp, passed: probePassed } = probeEval;
    const validSpecGapNote = Boolean(
      options.probeAdjudicationNote &&
        VALID_SPEC_GAP_NOTE_REGEX.test(options.probeAdjudicationNote.trim())
    );
    const probeAdjudicatedSpecGap =
      probeMatchesFp &&
      probe?.exitCode !== 0 &&
      options.adjudicateProbe === 'spec-gap' &&
      validSpecGapNote;

    if (!probePassed && !probeAdjudicatedSpecGap) {
      if (probe && !receiptSync.ok) {
        throw new SpecRuleError(
          'PROBE_EVIDENCE_REQUIRED',
          `PROBE_EVIDENCE_REQUIRED: Probe receipt integrity check failed for "${changeId}": ${receiptSync.reason} Re-run \`specrule probe ${changeId}\`.`
        );
      }
      if (probe && probeEval.codeDrifted && probe.exitCode === 0) {
        throw new SpecRuleError(
          'PROBE_EVIDENCE_REQUIRED',
          `PROBE_EVIDENCE_REQUIRED: Passing probe receipt for "${changeId}" is stale because code or test files changed afterward (probe FP \`${probe.codeFingerprint}\` != current FP \`${fingerprint}\`). Finish adding unit tests BEFORE \`specrule probe ${changeId}\`, or re-run \`specrule probe ${changeId}\`.`
        );
      }
      if (probeMatchesFp && probe?.exitCode !== 0) {
        if (options.adjudicateProbe === 'spec-gap' && !validSpecGapNote) {
          throw new SpecRuleError(
            'PROBE_EVIDENCE_REQUIRED',
            `PROBE_EVIDENCE_REQUIRED: --adjudicate-probe spec-gap requires a detailed --probe-note starting with "UNSPECIFIED: <explanation>" (>= 10 characters).`
          );
        }
        throw new SpecRuleError(
          'PROBE_EVIDENCE_REQUIRED',
          `PROBE_EVIDENCE_REQUIRED: Latest probe on "${changeId}" FAILED (exit ${probe?.exitCode}). Fix the defect & re-run \`specrule probe ${changeId}\`, OR if the probe hit an undefined spec gap pass --adjudicate-probe spec-gap --probe-note "UNSPECIFIED: <explanation>".`
        );
      }
      const probeLang = detectProjectProbeLang(projectRoot);
      const pyNote =
        probeLang === 'python' && !isHostPytestAvailable()
          ? ` ${PYTHON_NO_PYTEST_PROBE_HINT}`
          : '';
      throw new SpecRuleError(
        'PROBE_EVIDENCE_REQUIRED',
        `PROBE_EVIDENCE_REQUIRED: Strict-tier change "${changeId}" requires a fresh passing adversarial probe receipt matching code fingerprint \`${fingerprint}\` (run \`specrule probe ${changeId}\` after writing 2-4 probe cases under ${probeFileHint(probeLang, changeId)}).${pyNote}`
      );
    }
    if (probeAdjudicatedSpecGap) {
      warnings.push(
        `Probe failure explicitly adjudicated as spec-gap: ${options.probeAdjudicationNote!.trim()}`
      );
    }
  }

  const degraded =
    (reviewer === 'self-fallback' && effectiveTier !== 'light') ||
    (reviewer === 'host' && effectiveTier === 'strict') ||
    (plan.computedTier === 'strict' && effectiveTier !== 'strict') ||
    (meta.mode === 'quick' && resolvedStage1 === 'skipped');

  const resolvedStage2: ReviewStageStatus | undefined =
    options.stage2 ?? (options.stage1 === 'fail' ? undefined : sameFpPrev?.stage2);

  const nextReview: ChangeReviewRecord = {
    ...(resolvedStage1 ? { stage1: resolvedStage1 } : {}),
    ...(resolvedStage2 ? { stage2: resolvedStage2 } : {}),
    tier: effectiveTier,
    computedTier: plan.computedTier,
    reviewer,
    ...(degraded ? { degraded: true } : {}),
    ...(options.overrideTier?.trim() ? { overrideReason: options.overrideTier.trim() } : {}),
    fingerprint,
    artifactsFingerprint,
    updatedAt: now,
    ...(options.notes?.trim()
      ? { notes: options.notes.trim() }
      : sameFpPrev?.notes
        ? { notes: sameFpPrev.notes }
        : {}),
    ...(deferred.length > 0 ? { deferred } : {}),
    ...(deferred.length > 0 && deferApproved ? { deferApproved: true } : {})
  };

  // Re-read metadata immediately before atomic write to preserve concurrent verify fields
  const latestMeta = readChangeMetadata(changeDir, changeId);
  latestMeta.review = nextReview;
  if (
    latestMeta.probe &&
    options.adjudicateProbe &&
    options.probeAdjudicationNote?.trim()
  ) {
    latestMeta.probe.adjudication = options.adjudicateProbe;
    latestMeta.probe.adjudicationNote = options.probeAdjudicationNote.trim();
  }
  latestMeta.updatedAt = now;
  writeFileAtomically(
    path.join(changeDir, CHANGE_META_FILE),
    YAML.stringify(latestMeta, { indent: 2 })
  );

  // Save a lightweight workspace snapshot on PASS so `verify --refresh-review` can enforce exact post-review diff bounds
  const reviewPassedNow =
    meta.mode === 'quick'
      ? resolvedStage2 === 'pass' && (resolvedStage1 === 'skipped' || resolvedStage1 === 'pass')
      : resolvedStage1 === 'pass' && resolvedStage2 === 'pass';
  if (reviewPassedNow) {
    saveReviewedWorkspaceSnapshot(projectRoot, changeDir);
  }

  const evidencePath = path.join(changeDir, 'evidence.md');
  const lines = [
    `### Two-Stage Review Record — ${now}`,
    `- Workspace Fingerprint: \`${fingerprint}\``,
    `- Artifacts Fingerprint: \`${artifactsFingerprint}\``,
    `- Review Tier: \`${effectiveTier}\` (computed: \`${plan.computedTier}\`, reviewer: \`${reviewer}\`${degraded ? ', DEGRADED: single-context' : ''})`,
    `- Stage 1 Spec Compliance: ${nextReview.stage1 ? nextReview.stage1.toUpperCase() : 'PENDING'}`,
    `- Stage 2 Code Quality: ${nextReview.stage2 ? nextReview.stage2.toUpperCase() : 'PENDING'}`
  ];
  if (nextReview.overrideReason) {
    lines.push(`- Tier Override Reason: ${nextReview.overrideReason}`);
  }
  if (nextReview.deferred && nextReview.deferred.length > 0) {
    lines.push(
      `- Deferred Items (${nextReview.deferred.length}, ${nextReview.deferApproved ? 'APPROVED' : 'UNAPPROVED'}): ${nextReview.deferred.join(' | ')}`
    );
  }
  if (nextReview.notes) {
    lines.push(`- Notes: ${nextReview.notes}`);
  }
  const blockBody = lines.join('\n');

  if (fs.existsSync(evidencePath)) {
    const existing = fs.readFileSync(evidencePath, 'utf8');
    writeFileAtomically(evidencePath, upsertManagedReviewEvidence(existing, blockBody));
  } else {
    writeFileAtomically(
      evidencePath,
      upsertManagedReviewEvidence(`# Verification Evidence: ${changeId}`, blockBody)
    );
  }

  return {
    changeId,
    review: nextReview,
    computedTier: plan.computedTier,
    evidencePath,
    warnings
  };
}
