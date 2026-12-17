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
  ReviewerKind,
  ReviewStage1Status,
  ReviewStageStatus,
  ReviewTier,
  WorkflowMode
} from '../types.js';
import { writeFileAtomically } from './atomic-fs.js';
import { loadConfig } from './config.js';
import { mergeDeltaSpec } from './delta-merger.js';
import { SpecRuleError } from './errors.js';
import {
  computeArtifactsFingerprint,
  computeWorkspaceFingerprint
} from './fingerprint.js';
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
import { compareReviewTier, computeReviewPlan } from './review-planner.js';
import {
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
  currentFingerprint: string,
  currentArtifactsFingerprint: string
): { passed: boolean; stale: boolean; degraded: boolean } {
  const rec = meta.review;
  if (!rec) {
    return { passed: false, stale: false, degraded: false };
  }

  const degraded = Boolean(rec.degraded);
  if (rec.stage1 === 'fail' || rec.stage2 === 'fail') {
    return { passed: false, stale: false, degraded };
  }

  const stagesSatisfied =
    meta.mode === 'quick'
      ? rec.stage2 === 'pass' && (rec.stage1 === 'skipped' || rec.stage1 === 'pass')
      : rec.stage1 === 'pass' && rec.stage2 === 'pass';

  if (!stagesSatisfied) {
    return { passed: false, stale: false, degraded };
  }

  if (!rec.fingerprint || rec.fingerprint !== currentFingerprint) {
    return { passed: false, stale: true, degraded };
  }

  if (
    rec.artifactsFingerprint &&
    rec.artifactsFingerprint !== currentArtifactsFingerprint
  ) {
    return { passed: false, stale: true, degraded };
  }

  return { passed: true, stale: false, degraded };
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
  const currentArtifactsFingerprint = computeArtifactsFingerprint(projectRoot, changeId);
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
  const reviewEval = evaluateReviewStatus(
    meta,
    currentFingerprint,
    currentArtifactsFingerprint
  );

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
    ...(reviewEval.degraded ? { reviewDegraded: true } : {}),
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
    if (input.mode === 'quick') {
      return {
        phase: 'review',
        next: `Complete light Stage 2 self-review and run \`specrule review ${input.changeId} --tier light --no-stage1 --stage2 pass --notes "<summary>"\``
      };
    }
    return {
      phase: 'review',
      next: `Run \`specrule review ${input.changeId} --plan\`, complete review (/sr:review ${input.changeId}), and record via \`specrule review ${input.changeId} --stage1 pass --stage2 pass\``
    };
  }
  if (input.mode === 'quick') {
    return {
      phase: 'archive',
      next: `Archive quick change (\`specrule archive ${input.changeId} --skip-specs\`)`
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
  noStage1?: boolean;
  tier?: ReviewTier;
  overrideTier?: string;
  reviewer?: ReviewerKind;
  allowDegraded?: boolean;
  notes?: string;
  defer?: string[];
  deferApproved?: boolean;
}

export interface RecordReviewResult {
  changeId: string;
  review: ChangeReviewRecord;
  computedTier: ReviewTier;
  evidencePath: string;
  warnings: string[];
}

const DEFER_BLOCKING_PATTERN = /\b(?:critical|blocking)\b/i;
const MAX_UNAPPROVED_DEFERRALS = 3;

const REVIEW_BLOCK_START = '<!-- SPECRULE:REVIEW:START -->';
const REVIEW_BLOCK_END = '<!-- SPECRULE:REVIEW:END -->';

function upsertManagedReviewEvidence(existing: string, blockBody: string): string {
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
    if (DEFER_BLOCKING_PATTERN.test(cleaned)) {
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
    options.reviewer ?? (effectiveTier === 'light' ? 'host' : 'subagent');

  if (
    effectiveTier === 'strict' &&
    reviewer === 'self-fallback' &&
    !options.allowDegraded
  ) {
    throw new SpecRuleError(
      'REVIEW_DEGRADED_BLOCKED',
      `REVIEW_DEGRADED_BLOCKED: Strict-tier change "${changeId}" cannot be signed off with --reviewer self-fallback without explicit --allow-degraded acknowledgment.`
    );
  }

  const degraded =
    (reviewer === 'self-fallback' && effectiveTier !== 'light') ||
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
  latestMeta.updatedAt = now;
  writeFileAtomically(
    path.join(changeDir, CHANGE_META_FILE),
    YAML.stringify(latestMeta, { indent: 2 })
  );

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

export interface UpgradeModeResult {
  changeId: string;
  previousMode: WorkflowMode;
  mode: WorkflowMode;
  createdFiles: string[];
}

/**
 * One-way mode upgrade from `quick` -> `full`, scaffolding missing `design.md` and delta spec
 * without overwriting any existing change artifacts.
 */
export function upgradeChangeMode(
  projectRoot: string,
  changeId: string,
  targetMode: WorkflowMode,
  options: { capability?: string; lang?: ResolvedLanguage } = {}
): UpgradeModeResult {
  const changeDir = getChangeDir(projectRoot, changeId);
  if (!fs.existsSync(changeDir)) {
    throw new SpecRuleError('CHANGE_NOT_FOUND', `Change "${changeId}" not found.`);
  }

  const meta = readChangeMetadata(changeDir, changeId);
  if (meta.mode === 'full' && targetMode === 'quick') {
    throw new SpecRuleError(
      'MODE_DOWNGRADE_UNSUPPORTED',
      `MODE_DOWNGRADE_UNSUPPORTED: Cannot downgrade change "${changeId}" from full to quick mode. Full-mode changes must keep their design and delta specs.`
    );
  }

  const createdFiles: string[] = [];
  if (meta.mode === targetMode) {
    return { changeId, previousMode: meta.mode, mode: targetMode, createdFiles };
  }

  const lang: ResolvedLanguage = options.lang ?? 'en';
  const designPath = path.join(changeDir, 'design.md');
  if (!fs.existsSync(designPath)) {
    writeFileAtomically(designPath, renderDesignTemplate(changeId, meta.title, lang));
    createdFiles.push(designPath);
  }

  const existingCaps = listDeltaSpecCapabilities(changeDir);
  if (existingCaps.length === 0) {
    const capability = options.capability ? slugifyChangeId(options.capability) : changeId;
    const specPath = path.join(changeDir, 'specs', capability, 'spec.md');
    writeFileAtomically(specPath, renderDeltaSpecTemplate(capability, lang));
    createdFiles.push(specPath);
  }

  const previousMode = meta.mode;
  meta.mode = 'full';
  meta.updatedAt = new Date().toISOString();
  // Upgrading from quick to full invalidates any previous stage1-skipped quick review
  if (meta.review?.stage1 === 'skipped') {
    delete meta.review;
  }
  writeFileAtomically(
    path.join(changeDir, CHANGE_META_FILE),
    YAML.stringify(meta, { indent: 2 })
  );

  return { changeId, previousMode, mode: 'full', createdFiles };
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
      if (options.force) {
        const evidencePath = path.join(changeDir, 'evidence.md');
        const auditLine = `\n### Archive Force Override — ${new Date().toISOString()}\n- Archived with \`--force\` (safety gates explicitly overridden).\n`;
        if (fs.existsSync(evidencePath)) {
          const existing = fs.readFileSync(evidencePath, 'utf8');
          writeFileAtomically(evidencePath, `${existing.trimEnd()}\n${auditLine}`);
        } else {
          writeFileAtomically(evidencePath, `# Verification Evidence: ${changeId}\n${auditLine}`);
        }
      }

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
