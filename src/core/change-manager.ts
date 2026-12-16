import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import YAML from 'yaml';
import type {
  ChangeMetadata,
  ChangePhase,
  ChangeReviewRecord,
  ChangeSummary,
  EvidenceStatus,
  MergeDeltaStats,
  ResolvedLanguage,
  ReviewStageStatus,
  WorkflowMode
} from '../types.js';
import { loadConfig } from './config.js';
import { mergeDeltaSpec } from './delta-merger.js';
import { SpecRuleError } from './errors.js';
import { computeWorkspaceFingerprint } from './fingerprint.js';
import {
  CHANGE_META_FILE,
  getArchiveDir,
  getChangeDir,
  getChangesDir,
  getLivingSpecsDir,
  getSpecRuleRoot,
  isValidChangeId,
  slugifyChangeId
} from './paths.js';
import {
  hasTwoStageReviewMarkers,
  parseEvidenceStatus,
  parseLivingSpec,
  parseTasks
} from './spec-parser.js';
import {
  renderDeltaSpecTemplate,
  renderDesignTemplate,
  renderEvidenceTemplate,
  renderProposalTemplate,
  renderTasksTemplate
} from './templates.js';
import {
  auditCompetingPlanDirs,
  findCrossChangeConflicts,
  listDeltaSpecCapabilities,
  readChangeMetadata,
  validateChange
} from './validator.js';

export interface CreateChangeOptions {
  id: string;
  title?: string;
  mode?: WorkflowMode;
  capability?: string;
  lang: ResolvedLanguage;
}

export interface CreateChangeResult {
  changeId: string;
  changeDir: string;
  createdFiles: string[];
}

export function createChange(
  projectRoot: string,
  options: CreateChangeOptions
): CreateChangeResult {
  const changeId = isValidChangeId(options.id) ? options.id : slugifyChangeId(options.id);
  if (!isValidChangeId(changeId)) {
    throw new SpecRuleError(
      'INVALID_CHANGE_ID',
      `Invalid change ID "${options.id}". Use lowercase letters, digits, and hyphens.`
    );
  }

  const changeDir = getChangeDir(projectRoot, changeId);
  if (fs.existsSync(changeDir)) {
    throw new SpecRuleError('CHANGE_ALREADY_EXISTS', `Change "${changeId}" already exists.`);
  }

  const mode: WorkflowMode = options.mode ?? 'full';
  const title = options.title?.trim() || formatTitleFromId(changeId);
  const now = new Date().toISOString();

  fs.mkdirSync(changeDir, { recursive: true });
  const createdFiles: string[] = [];

  const meta: ChangeMetadata = {
    id: changeId,
    title,
    mode,
    phase: 'propose',
    createdAt: now,
    updatedAt: now
  };
  const metaPath = path.join(changeDir, CHANGE_META_FILE);
  fs.writeFileSync(metaPath, YAML.stringify(meta, { indent: 2 }), 'utf8');
  createdFiles.push(metaPath);

  const proposalPath = path.join(changeDir, 'proposal.md');
  fs.writeFileSync(
    proposalPath,
    renderProposalTemplate(changeId, title, mode, options.lang),
    'utf8'
  );
  createdFiles.push(proposalPath);

  if (mode === 'full') {
    const designPath = path.join(changeDir, 'design.md');
    fs.writeFileSync(designPath, renderDesignTemplate(changeId, title, options.lang), 'utf8');
    createdFiles.push(designPath);

    const capability = options.capability
      ? slugifyChangeId(options.capability)
      : changeId;
    const specDir = path.join(changeDir, 'specs', capability);
    fs.mkdirSync(specDir, { recursive: true });
    const specPath = path.join(specDir, 'spec.md');
    fs.writeFileSync(specPath, renderDeltaSpecTemplate(capability, options.lang), 'utf8');
    createdFiles.push(specPath);
  }

  const tasksPath = path.join(changeDir, 'tasks.md');
  fs.writeFileSync(tasksPath, renderTasksTemplate(changeId, title, options.lang), 'utf8');
  createdFiles.push(tasksPath);

  const evidencePath = path.join(changeDir, 'evidence.md');
  fs.writeFileSync(
    evidencePath,
    renderEvidenceTemplate(changeId, title, options.lang),
    'utf8'
  );
  createdFiles.push(evidencePath);

  const config = loadConfig(projectRoot);
  for (const extra of config.workflow.extraArtifacts) {
    if (extra.requiredIn === 'all' || extra.requiredIn === mode) {
      const extraPath = path.join(changeDir, extra.file);
      if (!fs.existsSync(extraPath)) {
        fs.mkdirSync(path.dirname(extraPath), { recursive: true });
        const heading = extra.description || extra.file;
        fs.writeFileSync(
          extraPath,
          `# ${heading}: ${title}\n\n- **Change ID**: \`${changeId}\`\n`,
          'utf8'
        );
        createdFiles.push(extraPath);
      }
    }
  }

  return { changeId, changeDir, createdFiles };
}

export function listActiveChangeIds(projectRoot: string): string[] {
  const dir = getChangesDir(projectRoot);
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && entry.name !== 'archive')
    .map((entry) => entry.name)
    .sort();
}

export function listArchivedChangeIds(projectRoot: string): string[] {
  const dir = getArchiveDir(projectRoot);
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort()
    .reverse();
}

export interface LivingSpecSummary {
  capability: string;
  requirementCount: number;
  scenarioCount: number;
  filePath: string;
}

export function listLivingSpecs(projectRoot: string): LivingSpecSummary[] {
  const dir = getLivingSpecsDir(projectRoot);
  if (!fs.existsSync(dir)) return [];
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  const specs: LivingSpecSummary[] = [];
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const specPath = path.join(dir, entry.name, 'spec.md');
    if (!fs.existsSync(specPath)) continue;
    const parsed = parseLivingSpec(fs.readFileSync(specPath, 'utf8'));
    const scenarioCount = parsed.requirements.reduce(
      (sum, r) => sum + r.scenarios.length,
      0
    );
    specs.push({
      capability: entry.name,
      requirementCount: parsed.requirements.length,
      scenarioCount,
      filePath: specPath
    });
  }
  return specs.sort((a, b) => a.capability.localeCompare(b.capability));
}

function evaluateReviewStatus(
  meta: ChangeMetadata,
  evidenceRaw: string,
  currentFingerprint: string
): { passed: boolean; stale: boolean } {
  const rec = meta.review;
  if (rec && rec.stage1 === 'pass' && rec.stage2 === 'pass') {
    if (rec.fingerprint && rec.fingerprint !== currentFingerprint) {
      return { passed: false, stale: true };
    }
    return { passed: true, stale: false };
  }
  const markers = hasTwoStageReviewMarkers(evidenceRaw);
  if (markers.stage1Passed && markers.stage2Passed) {
    return { passed: true, stale: false };
  }
  return { passed: false, stale: false };
}

export function getChangeSummary(projectRoot: string, changeId: string): ChangeSummary {
  const changeDir = getChangeDir(projectRoot, changeId);
  if (!fs.existsSync(changeDir)) {
    throw new SpecRuleError('CHANGE_NOT_FOUND', `Change "${changeId}" not found.`);
  }

  const config = loadConfig(projectRoot);
  const meta = readChangeMetadata(changeDir, changeId);
  const proposal = fs.existsSync(path.join(changeDir, 'proposal.md'));
  const design = fs.existsSync(path.join(changeDir, 'design.md'));
  const tasksExists = fs.existsSync(path.join(changeDir, 'tasks.md'));
  const evidenceExists = fs.existsSync(path.join(changeDir, 'evidence.md'));
  const deltaSpecs = listDeltaSpecCapabilities(changeDir);

  const tasks = tasksExists
    ? parseTasks(fs.readFileSync(path.join(changeDir, 'tasks.md'), 'utf8'))
    : { total: 0, completed: 0, pending: 0, items: [] };

  const currentFingerprint = computeWorkspaceFingerprint(projectRoot, {
    extraInputs: config.verification.inputs
  });
  const evidenceRaw = evidenceExists
    ? fs.readFileSync(path.join(changeDir, 'evidence.md'), 'utf8')
    : '';
  const evidenceStatus: EvidenceStatus = evidenceExists
    ? parseEvidenceStatus(evidenceRaw, currentFingerprint, {
        strictFingerprint: config.workflow.requireVerificationEvidence,
        metaVerifiedFingerprint: meta.verifiedFingerprint
      }).status
    : 'missing';
  const hasVerificationEvidence = evidenceStatus === 'valid';
  const reviewEval = evaluateReviewStatus(meta, evidenceRaw, currentFingerprint);

  const derived = inferPhaseAndNextStep({
    changeId,
    mode: meta.mode,
    proposal,
    design,
    deltaSpecsCount: deltaSpecs.length,
    tasksTotal: tasks.total,
    tasksCompleted: tasks.completed,
    evidenceStatus,
    requireTwoStageReview: config.workflow.requireTwoStageReview,
    reviewPassed: reviewEval.passed
  });

  return {
    id: changeId,
    title: meta.title,
    mode: meta.mode,
    phase: derived.phase,
    createdAt: meta.createdAt,
    updatedAt: meta.updatedAt,
    artifacts: {
      proposal,
      design,
      tasks: tasksExists,
      evidence: evidenceExists,
      deltaSpecs
    },
    tasks,
    evidenceStatus,
    hasVerificationEvidence,
    reviewPassed: reviewEval.passed,
    recommendedNext: derived.next
  };
}

function inferPhaseAndNextStep(input: {
  changeId: string;
  mode: WorkflowMode;
  proposal: boolean;
  design: boolean;
  deltaSpecsCount: number;
  tasksTotal: number;
  tasksCompleted: number;
  evidenceStatus: EvidenceStatus;
  requireTwoStageReview: boolean;
  reviewPassed: boolean;
}): { phase: ChangePhase; next: string } {
  if (!input.proposal || input.tasksTotal === 0) {
    return { phase: 'propose', next: `Complete proposal & tasks (/sr:propose ${input.changeId})` };
  }
  if (input.mode === 'full' && (!input.design || input.deltaSpecsCount === 0)) {
    return {
      phase: 'propose',
      next: `Add design.md and delta specs (/sr:propose ${input.changeId})`
    };
  }
  if (input.tasksCompleted < input.tasksTotal) {
    return {
      phase: 'execute',
      next: `Execute remaining ${input.tasksTotal - input.tasksCompleted} task(s) with TDD (/sr:execute ${input.changeId})`
    };
  }
  if (input.evidenceStatus === 'failed') {
    return {
      phase: 'verify',
      next: `Fix failing verification and re-run \`specrule verify ${input.changeId}\``
    };
  }
  if (input.evidenceStatus === 'stale') {
    return {
      phase: 'verify',
      next: `Workspace changed after verify — re-run \`specrule verify ${input.changeId}\` for fresh evidence`
    };
  }
  if (input.evidenceStatus !== 'valid') {
    return {
      phase: 'verify',
      next: `Run deterministic verification (\`specrule verify ${input.changeId}\`)`
    };
  }
  if (input.requireTwoStageReview && !input.reviewPassed) {
    return {
      phase: 'review',
      next: `Complete Two-Stage Review (/sr:review ${input.changeId}) and run \`specrule review ${input.changeId} --stage1 pass --stage2 pass\``
    };
  }
  return {
    phase: 'archive',
    next: `Preview diff (\`specrule diff ${input.changeId}\`) & archive (\`specrule archive ${input.changeId}\`)`
  };
}

export interface RecordReviewOptions {
  stage1?: ReviewStageStatus;
  stage2?: ReviewStageStatus;
  notes?: string;
}

export interface RecordReviewResult {
  changeId: string;
  review: ChangeReviewRecord;
  evidencePath: string;
}

/**
 * Records deterministic Two-Stage Review outcomes (Stage 1 Spec Compliance, Stage 2 Code Quality)
 * into `.specrule.yaml` bound to the current workspace fingerprint, and appends a log entry to `evidence.md`.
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
  const now = new Date().toISOString();

  const nextReview: ChangeReviewRecord = {
    stage1: options.stage1 ?? meta.review?.stage1,
    stage2: options.stage2 ?? meta.review?.stage2,
    fingerprint,
    updatedAt: now,
    notes: options.notes?.trim() || meta.review?.notes
  };
  meta.review = nextReview;
  meta.updatedAt = now;
  fs.writeFileSync(
    path.join(changeDir, CHANGE_META_FILE),
    YAML.stringify(meta, { indent: 2 }),
    'utf8'
  );

  const evidencePath = path.join(changeDir, 'evidence.md');
  const lines = [
    '',
    `### Two-Stage Review Record — ${now}`,
    `- Workspace Fingerprint: \`${fingerprint}\``,
    `- Stage 1 Spec Compliance: ${nextReview.stage1 ? nextReview.stage1.toUpperCase() : 'PENDING'}`,
    `- Stage 2 Code Quality: ${nextReview.stage2 ? nextReview.stage2.toUpperCase() : 'PENDING'}`
  ];
  if (nextReview.notes) {
    lines.push(`- Notes: ${nextReview.notes}`);
  }
  const block = `${lines.join('\n')}\n`;

  if (fs.existsSync(evidencePath)) {
    const existing = fs.readFileSync(evidencePath, 'utf8');
    fs.writeFileSync(evidencePath, `${existing.trimEnd()}\n${block}`, 'utf8');
  } else {
    fs.writeFileSync(
      evidencePath,
      `# Verification Evidence: ${changeId}\n${block}`,
      'utf8'
    );
  }

  return { changeId, review: nextReview, evidencePath };
}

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

function writeFileAtomically(targetPath: string, content: string): void {
  fs.mkdirSync(path.dirname(targetPath), { recursive: true });
  const tmpPath = `${targetPath}.specrule-tmp-${process.pid}-${crypto.randomBytes(4).toString('hex')}`;
  try {
    fs.writeFileSync(tmpPath, content, 'utf8');
    fs.renameSync(tmpPath, targetPath);
  } catch (err) {
    try {
      if (fs.existsSync(tmpPath)) fs.rmSync(tmpPath, { force: true });
    } catch {
      // Ignore temp cleanup failure
    }
    throw err;
  }
}

interface RollbackSnapshot {
  targetPath: string;
  previousContent: string | null;
}

function applySpecWritesWithBackup(
  projectRoot: string,
  changeId: string,
  planned: PlannedSpecWrite[],
  createDiskBackup: boolean
): RollbackSnapshot[] {
  const snapshots: RollbackSnapshot[] = [];
  const backupStamp = new Date().toISOString().replace(/[:.]/g, '-');
  const backupRoot = path.join(
    getSpecRuleRoot(projectRoot),
    '.backup',
    `${backupStamp}-${changeId}`
  );

  for (const write of planned) {
    const previousContent = fs.existsSync(write.targetPath)
      ? fs.readFileSync(write.targetPath, 'utf8')
      : null;
    snapshots.push({ targetPath: write.targetPath, previousContent });

    if (createDiskBackup && previousContent !== null) {
      const backupFile = path.join(backupRoot, `${write.capability}.spec.md`);
      fs.mkdirSync(path.dirname(backupFile), { recursive: true });
      fs.writeFileSync(backupFile, previousContent, 'utf8');
    }
  }

  try {
    for (const write of planned) {
      writeFileAtomically(write.targetPath, write.content);
    }
  } catch (err) {
    rollbackSpecWrites(snapshots);
    throw err;
  }

  return snapshots;
}

function rollbackSpecWrites(snapshots: RollbackSnapshot[]): void {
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
      // Best-effort rollback
    }
  }
}

export interface ArchiveChangeOptions {
  dryRun?: boolean;
  skipSpecs?: boolean;
  force?: boolean;
}

export interface ArchiveChangeResult {
  changeId: string;
  archiveDir: string;
  mergedCapabilities: Array<{
    capability: string;
    stats: MergeDeltaStats;
    warnings: string[];
  }>;
  dryRun: boolean;
  skippedSpecs: boolean;
  warnings: string[];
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

  const validation = validateChange(projectRoot, changeId, { strict: false });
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
    const evidenceRaw = fs.existsSync(path.join(changeDir, 'evidence.md'))
      ? fs.readFileSync(path.join(changeDir, 'evidence.md'), 'utf8')
      : '';
    const reviewEval = evaluateReviewStatus(meta, evidenceRaw, currentFingerprint);
    if (!reviewEval.passed) {
      if (reviewEval.stale) {
        throw new SpecRuleError('REVIEW_STALE', 'REVIEW_STALE');
      }
      throw new SpecRuleError('REVIEW_REQUIRED', 'REVIEW_REQUIRED');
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
  let targetArchiveDir = path.join(archiveRoot, `${datePrefix}-${changeId}`);
  if (fs.existsSync(targetArchiveDir)) {
    let suffix = 2;
    while (fs.existsSync(path.join(archiveRoot, `${datePrefix}-${changeId}-${suffix}`))) {
      suffix++;
    }
    targetArchiveDir = path.join(archiveRoot, `${datePrefix}-${changeId}-${suffix}`);
  }

  if (!options.dryRun) {
    const snapshots =
      plannedWrites.length > 0
        ? applySpecWritesWithBackup(projectRoot, changeId, plannedWrites, true)
        : [];

    try {
      const meta = readChangeMetadata(changeDir, changeId);
      meta.phase = 'archive';
      meta.updatedAt = new Date().toISOString();
      writeFileAtomically(
        path.join(changeDir, CHANGE_META_FILE),
        YAML.stringify(meta, { indent: 2 })
      );

      fs.mkdirSync(archiveRoot, { recursive: true });
      fs.renameSync(changeDir, targetArchiveDir);
    } catch (err) {
      // Automatically roll back living spec updates if rename/move fails (e.g. Windows EBUSY)
      rollbackSpecWrites(snapshots);
      throw err;
    }
  }

  return {
    changeId,
    archiveDir: targetArchiveDir,
    mergedCapabilities,
    dryRun: Boolean(options.dryRun),
    skippedSpecs: Boolean(options.skipSpecs),
    warnings
  };
}

export interface SyncChangeSpecsOptions {
  dryRun?: boolean;
  force?: boolean;
}

export interface SyncChangeSpecsResult {
  changeId: string;
  mergedCapabilities: Array<{
    capability: string;
    stats: MergeDeltaStats;
    warnings: string[];
  }>;
  dryRun: boolean;
}

/**
 * Idempotently merges a change's Delta Specs into specrule/specs/ WITHOUT archiving
 * the active change. Safe to execute repeatedly and cleanly followed by `archive`.
 */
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
    applySpecWritesWithBackup(projectRoot, changeId, plannedWrites, false);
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
    writeFileAtomically(
      path.join(changeDir, CHANGE_META_FILE),
      YAML.stringify(meta, { indent: 2 })
    );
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

export interface MigrateOpenSpecResult {
  found: boolean;
  copiedSpecs: number;
  copiedChanges: number;
  copiedArchives: number;
  dryRun: boolean;
}

export function migrateFromOpenSpec(
  projectRoot: string,
  options: { dryRun?: boolean } = {}
): MigrateOpenSpecResult {
  const openSpecRoot = path.join(projectRoot, 'openspec');
  if (!fs.existsSync(openSpecRoot)) {
    return {
      found: false,
      copiedSpecs: 0,
      copiedChanges: 0,
      copiedArchives: 0,
      dryRun: Boolean(options.dryRun)
    };
  }

  let copiedSpecs = 0;
  let copiedChanges = 0;
  let copiedArchives = 0;

  const srcSpecs = path.join(openSpecRoot, 'specs');
  const dstSpecs = getLivingSpecsDir(projectRoot);
  if (fs.existsSync(srcSpecs)) {
    for (const entry of fs.readdirSync(srcSpecs, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const target = path.join(dstSpecs, entry.name);
      if (!fs.existsSync(target)) {
        if (!options.dryRun) {
          fs.cpSync(path.join(srcSpecs, entry.name), target, { recursive: true });
        }
        copiedSpecs++;
      }
    }
  }

  const srcChanges = path.join(openSpecRoot, 'changes');
  const dstChanges = getChangesDir(projectRoot);
  if (fs.existsSync(srcChanges)) {
    for (const entry of fs.readdirSync(srcChanges, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      if (entry.name === 'archive') {
        const srcArchive = path.join(srcChanges, 'archive');
        const dstArchive = getArchiveDir(projectRoot);
        for (const arch of fs.readdirSync(srcArchive, { withFileTypes: true })) {
          if (!arch.isDirectory()) continue;
          const target = path.join(dstArchive, arch.name);
          if (!fs.existsSync(target)) {
            if (!options.dryRun) {
              fs.cpSync(path.join(srcArchive, arch.name), target, { recursive: true });
            }
            copiedArchives++;
          }
        }
        continue;
      }

      const target = path.join(dstChanges, entry.name);
      if (!fs.existsSync(target)) {
        if (!options.dryRun) {
          fs.cpSync(path.join(srcChanges, entry.name), target, { recursive: true });
          const metaPath = path.join(target, CHANGE_META_FILE);
          if (!fs.existsSync(metaPath)) {
            const now = new Date().toISOString();
            const meta: ChangeMetadata = {
              id: entry.name,
              title: formatTitleFromId(entry.name),
              mode: 'full',
              phase: 'propose',
              createdAt: now,
              updatedAt: now
            };
            fs.writeFileSync(metaPath, YAML.stringify(meta, { indent: 2 }), 'utf8');
          }
        }
        copiedChanges++;
      }
    }
  }

  return {
    found: true,
    copiedSpecs,
    copiedChanges,
    copiedArchives,
    dryRun: Boolean(options.dryRun)
  };
}

function formatTitleFromId(id: string): string {
  return id
    .split('-')
    .filter(Boolean)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(' ');
}
