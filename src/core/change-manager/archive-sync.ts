import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import YAML from 'yaml';
import type { MergeDeltaStats } from '../../types.js';
import { writeFileAtomically } from '../atomic-fs.js';
import { loadConfig } from '../config.js';
import { mergeDeltaSpec } from '../delta-merger.js';
import { SpecRuleError } from '../errors.js';
import { computeArtifactsFingerprint, computeWorkspaceFingerprint } from '../fingerprint.js';
import { deleteChangeBaselineAnchor, resolveGitProjectContext } from '../git-commits.js';
import {
  CHANGE_META_FILE,
  getArchiveDir,
  getChangeDir,
  getLivingSpecsDir,
  getSpecRuleRoot,
  toPosixPath
} from '../paths.js';
import { evaluateFreshProbeReceipt } from '../probe-runner/receipt-store.js';
import { verifyRedReceiptAtGreen } from '../red-receipt.js';
import { computeReviewPlan } from '../review-planner.js';
import { checkForbidGuardrails, checkLivingContractIntegrity, updateSpecIndex } from '../spec-index.js';
import { parseEvidenceStatus, parseTasks } from '../spec-parser.js';
import { scanScenarioTraceability } from '../traceability.js';
import {
  auditCompetingPlanDirs,
  findCrossChangeConflicts,
  listDeltaSpecCapabilities,
  readChangeMetadata,
  validateAll,
  validateChange
} from '../validator.js';
import { pruneDeadWorktreeSlices } from '../worktree-manager.js';
import { hasValidIsoDatePrefix } from './change-ids.js';
import { VALID_SPEC_GAP_NOTE_REGEX } from './defer-policy.js';
import { evaluateReviewStatus, getChangeSummary } from './lifecycle.js';
import { hasAnyDeltaSpecFile } from './review-record.js';
import { REVIEWED_SNAPSHOT_FILE } from './review-snapshot.js';
import type {
  ArchiveChangeOptions,
  ArchiveChangeResult,
  SyncChangeSpecsOptions,
  SyncChangeSpecsResult
} from './types.js';

interface PlannedSpecWrite {
  capability: string;
  targetPath: string;
  content: string;
  stats: MergeDeltaStats;
  warnings: string[];
}

function planDeltaMerges(
  projectRoot: string,
  changeId: string,
  options: { force?: boolean } = {}
): PlannedSpecWrite[] {
  const changeDir = getChangeDir(projectRoot, changeId);
  const meta = readChangeMetadata(changeDir, changeId);
  const syncedCaps = new Set(meta.syncedCapabilities ?? []);
  const deltaCaps = listDeltaSpecCapabilities(changeDir);
  const planned: PlannedSpecWrite[] = [];

  for (const cap of deltaCaps) {
    const deltaPath = path.join(changeDir, 'specs', cap, 'spec.md');
    const livingPath = path.join(getLivingSpecsDir(projectRoot), cap, 'spec.md');
    const baseMarkdown = fs.existsSync(livingPath)
      ? fs.readFileSync(livingPath, 'utf8')
      : null;
    const deltaMarkdown = fs.readFileSync(deltaPath, 'utf8');
    const mergeResult = mergeDeltaSpec(baseMarkdown, deltaMarkdown, cap, {
      idempotent: true,
      allowAlreadyRemoved: syncedCaps.has(cap)
    });

    if (mergeResult.errors.length > 0 && !options.force) {
      throw new SpecRuleError(
        'DELTA_MERGE_FAILED',
        `DELTA_MERGE_FAILED:${cap}\n${mergeResult.errors.map((e) => `  - ${e}`).join('\n')}`
      );
    }

    planned.push({
      capability: cap,
      targetPath: livingPath,
      content: mergeResult.mergedMarkdown,
      stats: mergeResult.stats,
      warnings: mergeResult.warnings
    });
  }

  return planned;
}

interface RollbackSnapshot {
  targetPath: string;
  previousContent: string | null;
}

interface SpecWriteBackupResult {
  snapshots: RollbackSnapshot[];
  backupRoot: string | null;
}

function ensureSafeTempPrivateDir(dirPath: string): void {
  fs.mkdirSync(dirPath, { recursive: true, mode: 0o700 });
  const lst = fs.lstatSync(dirPath);
  if (lst.isSymbolicLink() || !lst.isDirectory()) {
    throw new Error(`Refusing symlink or non-directory temp backup path: ${dirPath}`);
  }
  if (typeof process.getuid === 'function' && lst.uid !== process.getuid()) {
    throw new Error(`Refusing temp backup dir not owned by current user: ${dirPath}`);
  }
}

function applySpecWritesWithBackup(
  projectRoot: string,
  changeId: string,
  planned: PlannedSpecWrite[],
  createDiskBackup: boolean
): SpecWriteBackupResult {
  const snapshots: RollbackSnapshot[] = [];
  let backupRoot: string | null = null;
  const ensureTempBackupRoot = (): string => {
    if (backupRoot) return backupRoot;
    const uidTag = typeof process.getuid === 'function' ? String(process.getuid()) : 'local';
    const baseRoot = path.join(os.tmpdir(), `specrule-backups-${uidTag}`);
    ensureSafeTempPrivateDir(baseRoot);
    const repoHash = crypto
      .createHash('sha256')
      .update(path.resolve(projectRoot))
      .digest('hex')
      .slice(0, 16);
    const parentRoot = path.join(baseRoot, repoHash);
    ensureSafeTempPrivateDir(parentRoot);
    const safePrefix = `${changeId.replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 40)}-`;
    backupRoot = fs.mkdtempSync(path.join(parentRoot, safePrefix));
    if (process.platform !== 'win32') {
      try {
        fs.chmodSync(backupRoot, 0o700);
      } catch {
        // Best-effort permission hardening
      }
    }
    return backupRoot;
  };

  for (let idx = 0; idx < planned.length; idx++) {
    const write = planned[idx]!;
    const previousContent = fs.existsSync(write.targetPath)
      ? fs.readFileSync(write.targetPath, 'utf8')
      : null;
    snapshots.push({ targetPath: write.targetPath, previousContent });

    if (createDiskBackup && previousContent !== null) {
      const rootDir = ensureTempBackupRoot();
      const safeCap = write.capability.replace(/[^A-Za-z0-9._\u4e00-\u9fff-]/g, '_');
      const backupFile = path.join(rootDir, `${idx}-${safeCap}.spec.md`);
      fs.writeFileSync(backupFile, previousContent, { encoding: 'utf8', mode: 0o600 });
    }
  }

  try {
    for (const write of planned) {
      writeFileAtomically(write.targetPath, write.content);
    }
  } catch (err) {
    const rolledBack = rollbackSpecWrites(snapshots);
    if (rolledBack && backupRoot) {
      try {
        fs.rmSync(backupRoot, { recursive: true, force: true });
      } catch {
        // Best-effort cleanup
      }
    } else if (!rolledBack && backupRoot) {
      throw new Error(
        `${err instanceof Error ? err.message : String(err)} (rollback incomplete; disk backup preserved at ${backupRoot})`
      );
    }
    throw err;
  }

  return { snapshots, backupRoot };
}

function rollbackSpecWrites(snapshots: RollbackSnapshot[]): boolean {
  let ok = true;
  for (const snap of snapshots) {
    try {
      if (snap.previousContent === null) {
        if (fs.existsSync(snap.targetPath)) {
          fs.rmSync(snap.targetPath, { force: true });
        }
      } else {
        writeFileAtomically(snap.targetPath, snap.previousContent);
      }
    } catch {
      ok = false;
    }
  }
  return ok;
}

export function archiveChange(
  projectRoot: string,
  changeId: string,
  options: ArchiveChangeOptions = {}
): ArchiveChangeResult {
  const changeDir = getChangeDir(projectRoot, changeId);
  if (!fs.existsSync(changeDir)) {
    throw new SpecRuleError('CHANGE_NOT_FOUND', `Change "${changeId}" not found.`);
  }

  const config = loadConfig(projectRoot);
  const warnings: string[] = [];

  const validation = validateChange(projectRoot, changeId, {
    strict: true,
    ignoreEvidenceState: true
  });
  if (!validation.valid && !options.force) {
    const errorLines = validation.issues
      .filter((i) => i.severity === 'error')
      .map((i) => `  - [${i.code}] ${i.message}`)
      .join('\n');
    throw new SpecRuleError(
      'VALIDATION_BLOCKED',
      `VALIDATION_BLOCKED\n${errorLines}`,
      errorLines
    );
  }

  // Block `--skip-specs` whenever any delta spec file exists (full OR quick mode) unless `--force`
  if (options.skipSpecs && !options.force && hasAnyDeltaSpecFile(changeDir)) {
    throw new SpecRuleError(
      'ARCHIVE_SKIP_SPECS_BLOCKED',
      `ARCHIVE_SKIP_SPECS_BLOCKED: Change "${changeId}" defines delta spec(s) under specs/*/spec.md; refusing --skip-specs so living specs and contract tests are not silently bypassed. Run \`specrule archive ${changeId}\` without --skip-specs (or pass --force explicitly).`
    );
  }

  // Write-path cross-change conflict gate
  if (!options.skipSpecs && !options.force) {
    const conflicts = findCrossChangeConflicts(projectRoot, changeId);
    if (conflicts.length > 0) {
      const detail = conflicts
        .map(
          (c) =>
            `  - ${c.capability}::${c.requirement} (conflicts with: ${c.changeIds.filter((id) => id !== changeId).join(', ')})`
        )
        .join('\n');
      throw new SpecRuleError(
        'CROSS_CHANGE_CONFLICT',
        `CROSS_CHANGE_CONFLICT\n${detail}`,
        detail
      );
    }
  }

  // Post-hoc unbypassable Single-Source-of-Truth directory audit
  const competingFiles = auditCompetingPlanDirs(projectRoot);
  if (competingFiles.length > 0) {
    const detail = competingFiles.slice(0, 5).join(', ');
    if (config.workflow.guardMode === 'block' && !options.force) {
      throw new SpecRuleError(
        'COMPETING_PLANS_DETECTED',
        `COMPETING_PLANS_DETECTED: ${detail}`,
        detail
      );
    }
    warnings.push(
      `Competing plan/change files detected outside specrule/changes/: ${detail}`
    );
  }

  const summary = getChangeSummary(projectRoot, changeId);
  if (summary.tasks.pending > 0 && !options.force) {
    throw new SpecRuleError(
      'TASKS_INCOMPLETE',
      `TASKS_INCOMPLETE:${summary.tasks.completed}/${summary.tasks.total}`,
      `${summary.tasks.completed}/${summary.tasks.total}`
    );
  }

  if (config.workflow.requireVerificationEvidence && !options.force) {
    if (summary.evidenceStatus === 'missing') {
      throw new SpecRuleError('EVIDENCE_REQUIRED', 'EVIDENCE_REQUIRED');
    }
    if (summary.evidenceStatus === 'failed') {
      throw new SpecRuleError('EVIDENCE_FAILED', 'EVIDENCE_FAILED');
    }
    if (summary.evidenceStatus === 'stale') {
      throw new SpecRuleError('EVIDENCE_STALE', 'EVIDENCE_STALE');
    }
    if (summary.evidenceStatus === 'unverified') {
      throw new SpecRuleError('EVIDENCE_UNVERIFIED', 'EVIDENCE_UNVERIFIED');
    }
  }

  if (config.workflow.requireTwoStageReview && !options.force) {
    const meta = readChangeMetadata(changeDir, changeId);
    const currentFingerprint = computeWorkspaceFingerprint(projectRoot, {
      extraInputs: config.verification.inputs
    });
    const currentArtifactsFingerprint = computeArtifactsFingerprint(projectRoot, changeId);
    const reviewEval = evaluateReviewStatus(
      meta,
      currentFingerprint,
      currentArtifactsFingerprint
    );
    if (!reviewEval.passed) {
      if (reviewEval.stale) {
        throw new SpecRuleError('REVIEW_STALE', 'REVIEW_STALE');
      }
      throw new SpecRuleError('REVIEW_REQUIRED', 'REVIEW_REQUIRED');
    }
    if (reviewEval.degraded) {
      warnings.push(
        `DEGRADED REVIEW: "${changeId}" was reviewed in single-context/quick mode (${meta.review?.reviewer ?? 'host'}, tier=${meta.review?.tier ?? 'light'}).`
      );
    }
    // Re-verify strict floor & probe receipt at archive time (defeats manual .specrule.yaml tampering)
    const archivePlan = computeReviewPlan(projectRoot, changeId);
    if (archivePlan.riskFloor === 'strict' && meta.review?.tier === 'light') {
      throw new SpecRuleError(
        'REVIEW_TIER_DOWNGRADE',
        `REVIEW_TIER_DOWNGRADE: Archive blocked because "${changeId}" hits strict risk floor but recorded review tier is "light".`
      );
    }
    if (archivePlan.computedTier === 'strict' && meta.review) {
      const recTier = meta.review.tier ?? 'strict';
      const probe = meta.probe;
      const probeEval = evaluateFreshProbeReceipt(
        projectRoot,
        changeDir,
        probe,
        config,
        currentFingerprint
      );
      const { receiptSync, matchesFingerprint: probeMatchesFp, passed: probePassed } = probeEval;
      const probeAdjudicated =
        probeMatchesFp &&
        probe?.exitCode !== 0 &&
        probe?.adjudication === 'spec-gap' &&
        Boolean(probe?.adjudicationNote && VALID_SPEC_GAP_NOTE_REGEX.test(probe.adjudicationNote.trim()));

      if (recTier === 'light') {
        throw new SpecRuleError(
          'REVIEW_TIER_DOWNGRADE',
          `REVIEW_TIER_DOWNGRADE: Archive blocked because strict-tier change "${changeId}" cannot be closed at tier "light".`
        );
      }

      // Non-TTY CLI seal: NEVER allow hand-edited `.specrule.yaml` (`degraded: true`, `overrideReason`, or `spec-gap`)
      // to archive a strict-tier change without a genuine passing probe receipt!
      if (options.enforceNonTtyStrictSeal && !probePassed) {
        throw new SpecRuleError(
          'PROBE_EVIDENCE_REQUIRED',
          `PROBE_EVIDENCE_REQUIRED: Non-interactive archive of strict-tier change "${changeId}" requires a genuine passing adversarial probe receipt (degraded/override/spec-gap waivers require an interactive terminal).`
        );
      }

      if (recTier === 'standard') {
        if (!meta.review.degraded || !meta.review.overrideReason?.trim()) {
          throw new SpecRuleError(
            'REVIEW_TIER_DOWNGRADE',
            `REVIEW_TIER_DOWNGRADE: Archive blocked because strict-tier downgrade to "standard" on "${changeId}" lacks valid degraded + overrideReason audit trail.`
          );
        }
      } else if (!meta.review.degraded) {
        if (!probePassed && !probeAdjudicated) {
          throw new SpecRuleError(
            'PROBE_EVIDENCE_REQUIRED',
            `PROBE_EVIDENCE_REQUIRED: Archive blocked because strict-tier change "${changeId}" lacks a valid, consistent passing probe receipt (${receiptSync.reason ?? 'stale/missing probe'}).`
          );
        }
      }
    }
    if (meta.review?.deferred && meta.review.deferred.length > 0 && !meta.review.deferApproved) {
      warnings.push(
        `DEFERRED REVIEW ITEMS (${meta.review.deferred.length}, unapproved): ${meta.review.deferred.join('; ')}`
      );
    }
  }

  if (summary.mode === 'quick') {
    const quickPlan = computeReviewPlan(projectRoot, changeId);
    for (const qWarn of quickPlan.quickScopeWarnings) {
      warnings.push(qWarn);
    }
  }

  // Living-spec executable contract integrity & forbid guardrail checks (prevent silent deletion/shrinkage or guardrail bypass)
  if (!options.force) {
    const planForContracts = computeReviewPlan(projectRoot, changeId);
    const contractCheck = checkLivingContractIntegrity(
      projectRoot,
      planForContracts.productionFiles,
      { changeId }
    );
    if (!contractCheck.ok) {
      const detail = contractCheck.violations.map((v) => `  - ${v.message}`).join('\n');
      throw new SpecRuleError(
        'CONTRACT_TEST_SHRINK',
        `CONTRACT_TEST_SHRINK\n${detail}`,
        detail
      );
    }
    const metaForGuardrails = readChangeMetadata(changeDir, changeId);
    const guardrailCheck = checkForbidGuardrails(
      projectRoot,
      planForContracts.productionFiles,
      {
        changeId,
        baseSha: metaForGuardrails.baseSha,
        baseTree: metaForGuardrails.baseTree,
        mergedCommits: metaForGuardrails.mergedCommits
      }
    );
    if (!guardrailCheck.ok) {
      const primaryCode = guardrailCheck.violations[0]?.code ?? 'GUARDRAIL_VIOLATION';
      const detail = guardrailCheck.violations.map((v) => `  - ${v.message}`).join('\n');
      throw new SpecRuleError(primaryCode, `${primaryCode}\n${detail}`, detail);
    }
  }

  const plannedWrites = options.skipSpecs
    ? []
    : planDeltaMerges(projectRoot, changeId, { force: options.force });

  const mergedCapabilities = plannedWrites.map((w) => ({
    capability: w.capability,
    stats: w.stats,
    warnings: w.warnings
  }));

  const datePrefix = new Date().toISOString().slice(0, 10);
  const archiveRoot = getArchiveDir(projectRoot);
  const baseArchiveName = hasValidIsoDatePrefix(changeId)
    ? changeId
    : `${datePrefix}-${changeId}`;
  let targetArchiveDir = path.join(archiveRoot, baseArchiveName);
  if (fs.existsSync(targetArchiveDir)) {
    let suffix = 2;
    while (fs.existsSync(path.join(archiveRoot, `${baseArchiveName}-${suffix}`))) {
      suffix++;
    }
    targetArchiveDir = path.join(archiveRoot, `${baseArchiveName}-${suffix}`);
  }

  let forceAuditContext: { computedTier: string; nonTty: boolean } | null = null;
  if (options.force) {
    let forcedTier = 'unknown';
    try {
      forcedTier = computeReviewPlan(projectRoot, changeId).computedTier;
    } catch {
      // Best-effort tier inspection for force audit
    }
    const nonTty = !process.stdin.isTTY;
    forceAuditContext = { computedTier: forcedTier, nonTty };
    warnings.push(
      `FORCED ARCHIVE: Safety gates (including strict floor check, tier=${forcedTier}) explicitly overridden with --force${nonTty ? ' [non-TTY]' : ''}.`
    );
  }

  let postArchiveValidation: { valid: boolean; errors: string[] } | undefined;

  if (!options.dryRun) {
    const writeOutcome =
      plannedWrites.length > 0
        ? applySpecWritesWithBackup(projectRoot, changeId, plannedWrites, true)
        : { snapshots: [], backupRoot: null };
    const { snapshots, backupRoot } = writeOutcome;
    const metaFilePath = path.join(changeDir, CHANGE_META_FILE);
    const prevMetaRaw = fs.existsSync(metaFilePath) ? fs.readFileSync(metaFilePath, 'utf8') : null;
    const specIndexAbs = path.join(getSpecRuleRoot(projectRoot), 'spec-index.json');
    const prevSpecIndexExisted = fs.existsSync(specIndexAbs);
    const prevSpecIndexRaw = prevSpecIndexExisted ? fs.readFileSync(specIndexAbs, 'utf8') : null;

    try {
      const archiveNow = new Date().toISOString();
      if (options.force) {
        const evidencePath = path.join(changeDir, 'evidence.md');
        const auditLine = `\n### Archive Force Override — ${archiveNow}\n- Archived with \`--force\` (safety gates explicitly overridden; computedTier=\`${forceAuditContext?.computedTier ?? 'unknown'}\`, nonTTY=\`${forceAuditContext?.nonTty ?? true}\`).\n`;
        if (fs.existsSync(evidencePath)) {
          const existing = fs.readFileSync(evidencePath, 'utf8');
          writeFileAtomically(evidencePath, `${existing.trimEnd()}\n${auditLine}`);
        } else {
          writeFileAtomically(evidencePath, `# Verification Evidence: ${changeId}\n${auditLine}`);
        }
      }

      const meta = readChangeMetadata(changeDir, changeId);
      if (options.force) {
        meta.forced = true;
        meta.forcedAt = archiveNow;
      }
      if (meta.worktreeSlices && Object.keys(meta.worktreeSlices).length > 0) {
        try {
          const gitCtx = resolveGitProjectContext(projectRoot);
          if (gitCtx.isGit) {
            const prunedSlices = pruneDeadWorktreeSlices(gitCtx.repoRoot, meta.worktreeSlices);
            if (prunedSlices) {
              meta.worktreeSlices = prunedSlices;
            } else {
              delete meta.worktreeSlices;
            }
          }
        } catch {
          // Best-effort dead slice pruning: never block archive
        }
      }
      meta.phase = 'archive';
      meta.updatedAt = new Date().toISOString();
      writeFileAtomically(metaFilePath, YAML.stringify(meta, { indent: 2 }));

      if (plannedWrites.length > 0) {
        try {
          updateSpecIndex(projectRoot, {
            changeId,
            capabilities: plannedWrites.map((w) => w.capability),
            summary: meta.title,
            explicitPaths: meta.affects,
            changeDir,
            baseSha: meta.baseSha,
            baseTree: meta.baseTree,
            mergedCommits: meta.mergedCommits
          });
        } catch {
          // Non-fatal index update
        }
      }

      fs.mkdirSync(archiveRoot, { recursive: true });
      fs.renameSync(changeDir, targetArchiveDir);
      deleteChangeBaselineAnchor(projectRoot, changeId);

      // Clean up ephemeral review helpers AFTER rename succeeds so EBUSY rollback preserves `.probes/` intact
      const archivedProbesDir = path.join(targetArchiveDir, '.probes');
      if (fs.existsSync(archivedProbesDir)) {
        fs.rmSync(archivedProbesDir, { recursive: true, force: true });
      }
      for (const tempFile of [REVIEWED_SNAPSHOT_FILE, '.close-warned']) {
        const absTemp = path.join(targetArchiveDir, tempFile);
        if (fs.existsSync(absTemp)) {
          fs.rmSync(absTemp, { force: true });
        }
      }
      if (backupRoot) {
        try {
          fs.rmSync(backupRoot, { recursive: true, force: true });
        } catch {
          // Best-effort cleanup of temp rollback backup
        }
      }
    } catch (err) {
      // Automatically roll back living spec updates, spec-index.json & meta.phase if rename/move fails
      const rolledBack = rollbackSpecWrites(snapshots);
      if (prevSpecIndexRaw !== null) {
        try { writeFileAtomically(specIndexAbs, prevSpecIndexRaw); } catch {}
      } else if (!prevSpecIndexExisted && fs.existsSync(specIndexAbs)) {
        try { fs.rmSync(specIndexAbs, { force: true }); } catch {}
      }
      if (prevMetaRaw !== null && fs.existsSync(changeDir)) {
        try {
          writeFileAtomically(metaFilePath, prevMetaRaw);
        } catch {
          // Best-effort meta rollback
        }
      }
      if (rolledBack && backupRoot) {
        try {
          fs.rmSync(backupRoot, { recursive: true, force: true });
        } catch {
          // Best-effort cleanup
        }
      } else if (!rolledBack && backupRoot) {
        throw new Error(
          `${err instanceof Error ? err.message : String(err)} (rollback incomplete; disk backup preserved at ${backupRoot})`
        );
      }
      throw err;
    }

    // Auto-run validate --all silently after archive so agents don't need a separate validation turn
    const postResults = validateAll(projectRoot);
    const errors = postResults.flatMap((r) =>
      r.issues
        .filter((i) => i.severity === 'error')
        .map((i) => `[${r.target}] [${i.code}] ${i.message}`)
    );
    postArchiveValidation = {
      valid: errors.length === 0,
      errors
    };
  }

  return {
    changeId,
    archiveDir: targetArchiveDir,
    mergedCapabilities,
    dryRun: Boolean(options.dryRun),
    skippedSpecs: Boolean(options.skipSpecs),
    warnings,
    ...(postArchiveValidation ? { postArchiveValidation } : {})
  };
}

export function syncChangeSpecs(
  projectRoot: string,
  changeId: string,
  options: SyncChangeSpecsOptions = {}
): SyncChangeSpecsResult {
  const changeDir = getChangeDir(projectRoot, changeId);
  if (!fs.existsSync(changeDir)) {
    throw new SpecRuleError('CHANGE_NOT_FOUND', `Change "${changeId}" not found.`);
  }

  if (!options.force) {
    const conflicts = findCrossChangeConflicts(projectRoot, changeId);
    if (conflicts.length > 0) {
      const detail = conflicts
        .map(
          (c) =>
            `  - ${c.capability}::${c.requirement} (conflicts with: ${c.changeIds.filter((id) => id !== changeId).join(', ')})`
        )
        .join('\n');
      throw new SpecRuleError(
        'CROSS_CHANGE_CONFLICT',
        `CROSS_CHANGE_CONFLICT\n${detail}`,
        detail
      );
    }
  }

  const plannedWrites = planDeltaMerges(projectRoot, changeId, {
    force: options.force
  });

  if (plannedWrites.length === 0) {
    return {
      changeId,
      mergedCapabilities: [],
      dryRun: Boolean(options.dryRun)
    };
  }

  if (!options.dryRun) {
    const { snapshots } = applySpecWritesWithBackup(projectRoot, changeId, plannedWrites, false);
    const meta = readChangeMetadata(changeDir, changeId);
    const now = new Date().toISOString();
    meta.syncedAt = now;
    meta.syncedCapabilities = Array.from(
      new Set([
        ...(meta.syncedCapabilities ?? []),
        ...plannedWrites.map((w) => w.capability)
      ])
    ).sort();
    meta.updatedAt = now;
    try {
      writeFileAtomically(
        path.join(changeDir, CHANGE_META_FILE),
        YAML.stringify(meta, { indent: 2 })
      );
    } catch (err) {
      rollbackSpecWrites(snapshots);
      throw err;
    }
    try {
      updateSpecIndex(projectRoot, {
        changeId,
        capabilities: plannedWrites.map((w) => w.capability),
        summary: meta.title,
        explicitPaths: meta.affects,
        changeDir,
        baseSha: meta.baseSha,
        baseTree: meta.baseTree,
        mergedCommits: meta.mergedCommits
      });
    } catch {
      // Non-fatal index update
    }
  }

  return {
    changeId,
    mergedCapabilities: plannedWrites.map((w) => ({
      capability: w.capability,
      stats: w.stats,
      warnings: w.warnings
    })),
    dryRun: Boolean(options.dryRun)
  };
}
