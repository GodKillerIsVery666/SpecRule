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
  ReviewerKind,
  ReviewStage1Status,
  ReviewStageStatus,
  ReviewTier,
  WorkflowMode
} from '../types.js';
import { writeFileAtomically } from './atomic-fs.js';
import {
  computeChangeSpecHash,
  detectProjectProbeLang,
  probeFileHint,
  verifyProbeReceiptConsistency
} from './probe-runner.js';
import { stripHtmlCommentsOutsideCode } from './markdown-fence.js';
import { stripCommentsAndStrings } from './lexer.js';
import { loadConfig } from './config.js';
import { mergeDeltaSpec } from './delta-merger.js';
import { computeLineDiff } from './diff.js';
import { SpecRuleError } from './errors.js';
import {
  computeArtifactsFingerprint,
  computeWorkspaceFingerprint
} from './fingerprint.js';
import {
  captureChangeBaselineAnchor,
  deleteChangeBaselineAnchor,
  resolveGitProjectContext
} from './git-commits.js';
import {
  CHANGE_META_FILE,
  getArchiveDir,
  getChangeDir,
  getChangesDir,
  getLivingSpecsDir,
  getSpecRuleRoot,
  isValidChangeId,
  sanitizeCapabilityName,
  slugifyChangeId,
  toPosixPath
} from './paths.js';
import {
  compareReviewTier,
  computeReviewPlan,
  hasStrictRiskSignal,
  isHostPytestAvailable,
  isProductionSourcePath,
  isTestSourcePath,
  PYTHON_NO_PYTEST_PROBE_HINT
} from './review-planner.js';
import {
  checkForbidGuardrails,
  checkLivingContractIntegrity,
  updateSpecIndex
} from './spec-index.js';
import {
  countAssertionsInTestContent,
  extractAssertionTokens,
  extractTestBlocks,
  isStrictAppendOnlyBlockConserved,
  type TestBlockSnapshot,
  verifyRedReceiptAtGreen
} from './red-receipt.js';
import { countTestCases, scanScenarioTraceability } from './traceability.js';
import {
  parseEvidenceStatus,
  parseLivingSpec,
  parseTasks
} from './spec-parser.js';
import {
  renderDeltaSpecTemplate,
  renderProposalTemplate,
  renderQuickMicroSpecTemplate,
  renderTasksTemplate
} from './templates.js';
import {
  auditCompetingPlanDirs,
  findCrossChangeConflicts,
  listDeltaSpecCapabilities,
  readChangeMetadata,
  validateAll,
  validateChange
} from './validator.js';
import {
  checkChangeTouchGlobsConflict,
  inspectChangeActiveWorktrees,
  isCurrentProjectInsideChangeWorktree,
  normalizeGlob,
  pruneDeadWorktreeSlices,
  removeChangeWorktree
} from './worktree-manager.js';

export interface CreateChangeOptions {
  id: string;
  title?: string;
  mode?: WorkflowMode;
  capability?: string;
  noTasks?: boolean;
  touchGlobs?: string[];
  lang: ResolvedLanguage;
}

export interface CreateChangeResult {
  changeId: string;
  changeDir: string;
  createdFiles: string[];
}

export { DEFAULT_STALE_CHANGE_DAYS, getChangeStaleDays } from './validator.js';

/**
 * Resolves and validates a capability directory inside `changeDir/specs/` against path traversal.
 */
function resolveSafeCapabilitySpecDir(
  changeDir: string,
  rawCapability: string | undefined,
  fallbackId: string
): { capability: string; specDir: string } {
  const capability =
    rawCapability !== undefined ? sanitizeCapabilityName(rawCapability) : fallbackId;
  const specsRoot = path.resolve(changeDir, 'specs');
  const specDir = path.resolve(specsRoot, capability);
  const rel = path.relative(specsRoot, specDir);
  if (!rel || rel === '.' || rel.startsWith('..') || path.isAbsolute(rel)) {
    throw new SpecRuleError(
      'INVALID_CAPABILITY_NAME',
      `Invalid capability name "${rawCapability ?? fallbackId}": resolved path escapes specs/ directory.`
    );
  }
  return { capability, specDir };
}

/**
 * Extracts concrete scenarios (`#### Scenario [Sn]:`) and non-placeholder `### Invariant:` lines
 * from a quick-mode micro `spec.md` into a valid, placeholder-free delta spec.
 * Returns `null` when micro spec only contains template placeholders.
 */
function buildMigratedDeltaFromQuickSpec(
  capability: string,
  title: string,
  microSpecRaw: string
): string | null {
  // Mask fenced code blocks & strip closed HTML comments strictly outside code spans
  const strippedHtml = stripHtmlCommentsOutsideCode(microSpecRaw.replace(/\r\n/g, '\n'));
  const lines = strippedHtml.split('\n');

  const scenarioBlocks: string[] = [];
  const invariantLines: string[] = [];
  let inScenario = false;
  let currentScenario: string[] = [];
  let inInvariant = false;
  let currentInvPrefix = '';
  let currentInvBody: string[] = [];

  const flushScenario = () => {
    if (currentScenario.length > 0) {
      const text = currentScenario.join('\n').trim();
      if (text) scenarioBlocks.push(text);
      currentScenario = [];
    }
    inScenario = false;
  };

  const flushInvariant = () => {
    if (inInvariant) {
      const body = currentInvBody
        .map((l) => l.trim())
        .filter(Boolean)
        .join(' ')
        .trim();
      if (body.length > 0 && !/^(?:TODO|TBD|\.\.\.)$/i.test(body)) {
        invariantLines.push(`${currentInvPrefix} ${body}`);
      }
      currentInvPrefix = '';
      currentInvBody = [];
      inInvariant = false;
    }
  };

  for (const line of lines) {
    const trimmed = line.trim();
    if (/^#{1,4}\s*(?:Scenario|场景)\s*\[[^\]]+\]/i.test(trimmed)) {
      flushScenario();
      flushInvariant();
      inScenario = true;
      currentScenario.push(trimmed.replace(/^#{1,4}\s*/, '#### '));
      continue;
    }
    if (/^###\s*(?:Invariant|不变量)\s*[:：]/i.test(trimmed)) {
      flushScenario();
      flushInvariant();
      const colonIdx = trimmed.search(/[:：]/);
      currentInvPrefix = trimmed.slice(0, colonIdx + 1).trim();
      const sameLineBody = colonIdx >= 0 ? trimmed.slice(colonIdx + 1).trim() : '';
      inInvariant = true;
      if (sameLineBody) currentInvBody.push(sameLineBody);
      continue;
    }
    if (inInvariant) {
      if (!trimmed || /^#{1,4}\s+/.test(trimmed)) {
        flushInvariant();
      } else {
        currentInvBody.push(trimmed);
        continue;
      }
    }
    if (inScenario) {
      if (/^#{1,3}\s+/.test(trimmed)) {
        flushScenario();
      } else {
        currentScenario.push(line);
      }
    }
  }
  flushScenario();
  flushInvariant();

  if (scenarioBlocks.length === 0) return null;

  const hasPlaceholder = scenarioBlocks.some((b) =>
    /\bTODO\b|\bTBD\b|\[Requirement/i.test(b)
  );
  if (hasPlaceholder) return null;

  const sections: string[] = [
    `# Delta Spec: ${capability}`,
    '',
    '## ADDED Requirements',
    '',
    `### Requirement: ${title}`,
    `The system SHALL implement the validated behaviors and boundaries migrated from quick spec \`${capability}\`.`,
    '',
    scenarioBlocks.join('\n\n')
  ];
  if (invariantLines.length > 0) {
    sections.push('', ...invariantLines);
  }
  sections.push('');
  return sections.join('\n');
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
  // Validate capability BEFORE creating any files on disk (prevents half-created change dirs)
  const resolvedCap =
    mode === 'full'
      ? resolveSafeCapabilitySpecDir(changeDir, options.capability, changeId)
      : null;

  const normalizedTouchGlobs = (options.touchGlobs ?? [])
    .map(normalizeGlob)
    .filter(Boolean);
  if (normalizedTouchGlobs.length > 0) {
    const touchConflicts = checkChangeTouchGlobsConflict(
      projectRoot,
      changeId,
      normalizedTouchGlobs
    );
    if (touchConflicts.length > 0) {
      const detail = touchConflicts
        .map((c) => `"${c.globA}" overlaps active change "${c.otherChangeId}" ("${c.globB}")`)
        .join('; ');
      throw new SpecRuleError(
        'WORKTREE_WRITE_SET_CONFLICT',
        `WORKTREE_WRITE_SET_CONFLICT: ${detail}`
      );
    }
  }

  const title = options.title?.trim() || formatTitleFromId(changeId);
  const now = new Date().toISOString();
  const baselineAnchor = captureChangeBaselineAnchor(projectRoot, changeId);

  fs.mkdirSync(changeDir, { recursive: true });
  const createdFiles: string[] = [];

  const meta: ChangeMetadata = {
    id: changeId,
    title,
    mode,
    phase: mode === 'quick' ? 'execute' : 'propose',
    createdAt: now,
    updatedAt: now,
    ...(baselineAnchor.baseSha ? { baseSha: baselineAnchor.baseSha } : {}),
    ...(baselineAnchor.baseTree ? { baseTree: baselineAnchor.baseTree } : {}),
    ...(normalizedTouchGlobs.length > 0 ? { touchGlobs: normalizedTouchGlobs } : {})
  };
  const metaPath = path.join(changeDir, CHANGE_META_FILE);
  fs.writeFileSync(metaPath, YAML.stringify(meta, { indent: 2 }), 'utf8');
  createdFiles.push(metaPath);

  if (mode === 'quick') {
    const microSpecPath = path.join(changeDir, 'spec.md');
    fs.writeFileSync(
      microSpecPath,
      renderQuickMicroSpecTemplate(changeId, title, options.lang),
      'utf8'
    );
    createdFiles.push(microSpecPath);
  }

  if (mode === 'full' && resolvedCap) {
    const proposalPath = path.join(changeDir, 'proposal.md');
    fs.writeFileSync(
      proposalPath,
      renderProposalTemplate(changeId, title, mode, options.lang),
      'utf8'
    );
    createdFiles.push(proposalPath);

    const { capability, specDir } = resolvedCap;
    fs.mkdirSync(specDir, { recursive: true });
    const specPath = path.join(specDir, 'spec.md');
    fs.writeFileSync(specPath, renderDeltaSpecTemplate(capability, options.lang), 'utf8');
    createdFiles.push(specPath);

    if (!options.noTasks) {
      const tasksPath = path.join(changeDir, 'tasks.md');
      fs.writeFileSync(tasksPath, renderTasksTemplate(changeId, title, options.lang), 'utf8');
      createdFiles.push(tasksPath);
    }
  }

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
    .filter((entry) => entry.isDirectory() && entry.name !== 'archive' && entry.name !== 'abandoned')
    .map((entry) => entry.name)
    .sort();
}

export interface AbandonCleanedWorktreeRecord {
  slice?: string;
  worktreePath: string | null;
  branch: string | null;
  headSha?: string;
  forced: boolean;
}

export interface AbandonChangeResult {
  changeId: string;
  abandonedDir: string;
  reason: string;
  abandonedAt: string;
  cleanedWorktrees?: AbandonCleanedWorktreeRecord[];
}

/**
 * Moves a stale or abandoned active change into `specrule/changes/abandoned/<YYYY-MM-DD>-<id>`
 * so timed-out or superseded work never blocks new sessions.
 * Atomically inspects and cleans linked worktrees/slices BEFORE moving `changeDir` or deleting
 * the baseline anchor: clean merged worktrees are auto-removed; dirty (incl. untracked) or
 * unmerged worktrees fail closed with `WORKTREE_ACTIVE` unless `options.force` is set (which
 * durably fsyncs discarded branch SHAs into `abandoned.json` before deletion).
 */
export function abandonChange(
  projectRoot: string,
  changeId: string,
  reason: string,
  options: { force?: boolean } = {}
): AbandonChangeResult {
  const insideSelf = isCurrentProjectInsideChangeWorktree(projectRoot, changeId);
  if (insideSelf) {
    throw new SpecRuleError(
      'WORKTREE_ACTIVE',
      `WORKTREE_ACTIVE: Cannot abandon change "${changeId}" from inside its own linked worktree (${insideSelf.worktreePath}, branch "${insideSelf.branch}"). Switch to the primary repository worktree first.`
    );
  }

  const changeDir = getChangeDir(projectRoot, changeId);
  if (!fs.existsSync(changeDir)) {
    throw new SpecRuleError('CHANGE_NOT_FOUND', `Change "${changeId}" not found.`);
  }

  const activeWorktrees = inspectChangeActiveWorktrees(projectRoot, changeId);
  const selfCwdHit = activeWorktrees.find((w) => w.isCurrentCwd);
  if (selfCwdHit) {
    throw new SpecRuleError(
      'WORKTREE_ACTIVE',
      `WORKTREE_ACTIVE: Cannot abandon change "${changeId}" while current working directory is inside active worktree "${selfCwdHit.worktreePath}". Switch to the primary repository worktree first.`
    );
  }

  const blockers = activeWorktrees.filter((w) => w.dirty || w.unmerged);
  if (blockers.length > 0 && !options.force) {
    const details = blockers
      .map((b) => {
        const flags = [b.dirty ? `dirty(${b.dirtyCount})` : null, b.unmerged ? 'unmerged' : null]
          .filter(Boolean)
          .join('+');
        const label = b.slice ? `slice "${b.slice}"` : 'main';
        return `${label} [${flags}] branch=${b.branch ?? '(none)'} path=${b.worktreePath ?? '(none)'}`;
      })
      .join('; ');
    throw new SpecRuleError(
      'WORKTREE_ACTIVE',
      `WORKTREE_ACTIVE: Refusing to abandon "${changeId}" while dirty or unmerged worktree(s) remain: ${details}. Clean/merge them via \`specrule worktree remove ${changeId} --all-slices\` or pass \`specrule abandon ${changeId} --force\` to record SHAs and discard.`
    );
  }

  const cleanReason = reason.trim() || 'Abandoned stale change';
  const abandonedRoot = path.join(getChangesDir(projectRoot), 'abandoned');
  fs.mkdirSync(abandonedRoot, { recursive: true });

  const now = new Date();
  const stamp = now.toISOString().slice(0, 10);
  let targetDir = path.join(abandonedRoot, `${stamp}-${changeId}`);
  let suffix = 2;
  while (fs.existsSync(targetDir)) {
    targetDir = path.join(abandonedRoot, `${stamp}-${changeId}-${suffix++}`);
  }

  const abandonedAt = now.toISOString();
  const abandonedJsonPath = path.join(changeDir, 'abandoned.json');
  const existingCleaned: AbandonCleanedWorktreeRecord[] = [];
  if (fs.existsSync(abandonedJsonPath)) {
    try {
      const prev = JSON.parse(fs.readFileSync(abandonedJsonPath, 'utf8')) as {
        cleanedWorktrees?: AbandonCleanedWorktreeRecord[];
      };
      if (Array.isArray(prev?.cleanedWorktrees)) {
        existingCleaned.push(...prev.cleanedWorktrees);
      }
    } catch {
      // Ignore corrupt prior audit file
    }
  }

  const newCleaned: AbandonCleanedWorktreeRecord[] = activeWorktrees.map((w) => ({
    ...(w.slice ? { slice: w.slice } : {}),
    worktreePath: w.worktreePath,
    branch: w.branch,
    ...(w.headSha ? { headSha: w.headSha } : {}),
    forced: Boolean(options.force && (w.dirty || w.unmerged))
  }));
  // Merge & deduplicate with any prior partial-failure audit entries so retries NEVER overwrite discarded SHAs!
  const cleanedWorktrees: AbandonCleanedWorktreeRecord[] = [];
  const seenAuditKeys = new Set<string>();
  for (const rec of [...existingCleaned, ...newCleaned]) {
    const key = `${rec.slice ?? ''}::${rec.branch ?? ''}::${rec.headSha ?? ''}::${rec.worktreePath ?? ''}`;
    if (seenAuditKeys.has(key)) continue;
    seenAuditKeys.add(key);
    cleanedWorktrees.push(rec);
  }

  // Persist audit metadata (including discarded branch HEAD SHAs) with fsync BEFORE destructive deletion!
  writeFileAtomically(
    abandonedJsonPath,
    `${JSON.stringify(
      {
        changeId,
        abandonedAt,
        reason: cleanReason,
        ...(cleanedWorktrees.length > 0 ? { cleanedWorktrees } : {})
      },
      null,
      2
    )}\n`,
    { fsync: true }
  );

  // Clean all associated worktrees/slices BEFORE moving changeDir or deleting baseline anchor.
  // If any removal fails or leaves an orphan worktree/branch, fail closed without moving changeDir.
  for (const w of activeWorktrees) {
    removeChangeWorktree(projectRoot, changeId, {
      ...(w.slice ? { slice: w.slice } : {}),
      force: Boolean(options.force)
    });
  }
  const leftoverWorktrees = inspectChangeActiveWorktrees(projectRoot, changeId);
  if (leftoverWorktrees.length > 0) {
    throw new SpecRuleError(
      'WORKTREE_ERROR',
      `WORKTREE_ERROR: Failed to fully clean worktree(s) for "${changeId}": ${leftoverWorktrees.map((w) => w.branch ?? w.worktreePath ?? '(unknown)').join(', ')}. Change directory was not moved.`
    );
  }

  fs.renameSync(changeDir, targetDir);
  deleteChangeBaselineAnchor(projectRoot, changeId);

  return {
    changeId,
    abandonedDir: targetDir,
    reason: cleanReason,
    abandonedAt,
    ...(cleanedWorktrees.length > 0 ? { cleanedWorktrees } : {})
  };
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

/**
 * Finds the most recent archived directory matching a given changeId (e.g. `2026-12-17-<changeId>`).
 */
export function findArchivedChangeDir(
  projectRoot: string,
  changeId: string
): string | null {
  const archived = listArchivedChangeIds(projectRoot);
  const pattern = new RegExp(`^\\d{4}-\\d{2}-\\d{2}-${changeId.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?:-\\d+)?$`);
  const match = archived.find((name) => pattern.test(name));
  return match ? path.join(getArchiveDir(projectRoot), match) : null;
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

  if (!rec.artifactsFingerprint || rec.artifactsFingerprint !== currentArtifactsFingerprint) {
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
  if (input.mode === 'full') {
    if (!input.proposal || input.deltaSpecsCount === 0) {
      return {
        phase: 'propose',
        next: `Author proposal.md (<=15 lines) and delta specs (/sr:propose ${input.changeId})`
      };
    }
  }
  if (input.tasksTotal > 0 && input.tasksCompleted < input.tasksTotal) {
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
      next:
        input.mode === 'quick'
          ? `Workspace changed — run \`specrule verify ${input.changeId} --close --notes "<summary>"\``
          : `Workspace changed after verify — re-run \`specrule verify ${input.changeId}\` for fresh evidence`
    };
  }
  if (input.evidenceStatus !== 'valid') {
    return {
      phase: 'verify',
      next:
        input.mode === 'quick'
          ? `Verify & close in one step: \`specrule verify ${input.changeId} --close --notes "<summary>"\``
          : `Run deterministic verification (\`specrule verify ${input.changeId}\`)`
    };
  }
  if (input.requireTwoStageReview && !input.reviewPassed) {
    if (input.mode === 'quick') {
      return {
        phase: 'review',
        next: `Close via \`specrule verify ${input.changeId} --close --notes "<summary>"\` or record light review`
      };
    }
    return {
      phase: 'review',
      next: `Inspect \`.review-brief.md\`, complete review (/sr:review ${input.changeId}), and run \`specrule review ${input.changeId} --stage1 pass --stage2 pass --notes "<summary>"\``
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
    next: `Archive & validate living specs (\`specrule archive ${input.changeId}\`)`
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
  adjudicateProbe?: 'fixed' | 'spec-gap';
  probeAdjudicationNote?: string;
}

export interface RecordReviewResult {
  changeId: string;
  review: ChangeReviewRecord;
  computedTier: ReviewTier;
  evidencePath: string;
  warnings: string[];
}

const DEFER_EN_SEVERITY_TERMS = 'critical|blocking|blocker|p0|sev[\\s._-]?[01]';

const DEFER_EN_DEFECT_TERMS =
  'auth(?:entication|orization)?[\\s_-]+bypass(?:es|ed|ing)?|privilege[\\s_-]+escalations?|broken[\\s_-]+access[\\s_-]+control|idor|sql[\\s_-]+injections?|sqli|command[\\s_-]+injections?|code[\\s_-]+injections?|remote[\\s_-]+code[\\s_-]+execution|rce|path[\\s_-]+traversals?|directory[\\s_-]+traversals?|xss|csrf|ssrf|security[\\s_-]+vulnerabilit(?:y|ies)|vulnerabilit(?:y|ies)|data[\\s_-]+loss(?:es)?|data[\\s_-]+corruptions?|double[\\s_-]+spend(?:s|ing)?';

const DEFER_ZH_SEVERITY_TERMS =
  '严\\s*重|嚴\\s*重|阻\\s*断|阻\\s*斷|阻\\s*塞|致\\s*命|高\\s*危|不\\s*可\\s*发\\s*布|不\\s*可\\s*發\\s*布';

const DEFER_ZH_DEFECT_TERMS =
  '安\\s*全\\s*漏\\s*洞|注\\s*入\\s*漏\\s*洞|漏\\s*洞|鉴\\s*权\\s*绕\\s*过|鑑\\s*權\\s*繞\\s*過|认\\s*证\\s*绕\\s*过|認\\s*證\\s*繞\\s*過|权\\s*限\\s*绕\\s*过|權\\s*限\\s*繞\\s*過|越\\s*权|越\\s*權|提\\s*权|提\\s*權|sql\\s*注\\s*入|命\\s*令\\s*注\\s*入|代\\s*码\\s*注\\s*入|代\\s*碼\\s*注\\s*入|代\\s*码\\s*执\\s*行|代\\s*碼\\s*執\\s*行|路\\s*径\\s*遍\\s*历|路\\s*徑\\s*遍\\s*歷|目\\s*录\\s*穿\\s*越|目\\s*錄\\s*穿\\s*越|跨\\s*站\\s*脚\\s*本|跨\\s*站\\s*腳\\s*本|数\\s*据\\s*丢\\s*失|數\\s*據\\s*丟\\s*失|数\\s*据\\s*损\\s*坏|數\\s*據\\s*損\\s*壞|资\\s*金\\s*损\\s*失|資\\s*金\\s*損\\s*失|超\\s*退|双\\s*花|雙\\s*花';

const DEFER_BLOCKING_PATTERN = new RegExp(
  `(?<![A-Za-z0-9])(?:${DEFER_EN_SEVERITY_TERMS}|${DEFER_EN_DEFECT_TERMS})(?![A-Za-z0-9])|(?:${DEFER_ZH_SEVERITY_TERMS}|${DEFER_ZH_DEFECT_TERMS})`,
  'i'
);

const DEFER_CLAUSE_SPLIT_RE =
  /[，,；;。、|\n]+|(?<!\bsev)(?<!\d)\.(?!\d)|\s+\/\s+|\b(?:but|however|although|though)\b|(?<!\b(?:not|never)\s+)\byet\b|但(?:是)?|然而|不过|不過|却|卻|可是|(?:且|并且|並且|以及|并|並|\band\b)(?=\s*(?:存在|仍有|仍存在|有|发现|發現|未修复|未修復|未解决|未解決|尚未|含|包含|出现|出現|发生|發生|触发|觸發|遗留|遺留|可能|导致|導致|has|have|contains?|exists?|unfixed|unresolved|remains?|still|leaves?|causes?))/gi;

const DEFER_EN_DOUBLE_NEG_LOOKBEHIND =
  '(?<!\\b(?:not|never|hardly|scarcely|cannot|unsure|uncertain|unverified)(?:\\s+(?:yet|really|truly|completely|entirely|fully|always|necessarily|guaranteed|sure|certain))?\\s+)(?<!n\'t(?:\\s+(?:yet|really|truly|completely|entirely|fully|always|necessarily|guaranteed|sure|certain))?\\s+)(?<!whether\\s+or\\s+not\\s+)';

const DEFER_EN_DEFENSE_LOOKAHEAD =
  '(?!(?:\\s+(?:protection|defense|defence|sanitization|sanitisation|sanitizer|sanitizers|escaping|validation|validator|validators|verification|check|checks|guard|guards|mitigation|filtering|filter|encoding|encoder|token|tokens|header|headers|control|controls|prevention|hardening|middleware|allowlist|allowlists|whitelist|whitelists|parameterization|parametrisation|firewall|policy|policies))\\b)';

const DEFER_ZH_DOUBLE_NEG_LOOKBEHIND =
  '(?<!有)(?<!是否)(?<!(?:不得|不是|并非|並非|绝非|絕非|绝不|絕不|不能保证|不能保證|无法保证|無法保證|难以保证|難以保證|不能确定|不能確定|尚不确定|尚不確定|无法确认|無法確認|并未确认|並未確認|未确认|未確認|尚未确认|尚未確認|无法排除|無法排除|尚未排除|未排除)(?:完全|绝对|絕對|彻底|徹底|真的|一定|必然|百分之百|毫|全)?)';

const DEFER_ZH_DEFENSE_LOOKAHEAD =
  '(?!\\s*(?:防护|防護|防御|防禦|校验|校驗|验证|驗證|过滤|過濾|转义|轉義|检测|檢測|拦截|攔截|拦截器|攔截器|保护|保護|机制|機制|措施|控制|加固|检查|檢查|策略|令牌|清洗|白名单|白名單|参数化|參數化|编码|編碼|中间件|中間件))';

// 1. Negated SEVERITY qualifier (`non-blocking`, `non-critical`, `not a P0`, `非阻断`, `非高危`, `无严重问题`, `无严重安全问题`):
//    NEVER consumes a following concrete security/vulnerability noun (so `non-blocking vulnerability`, `no critical auth bypass`,
//    `非阻断安全漏洞`, `无严重SQL注入` STILL BLOCK!).
const DEFER_EN_NEGATED_SEVERITY_RE = new RegExp(
  `${DEFER_EN_DOUBLE_NEG_LOOKBEHIND}(?<![A-Za-z0-9])(?:non[-\\s]?|not\\s+(?:a\\s+|an\\s+|any\\s+)?|no\\s+(?:known\\s+|detected\\s+|found\\s+)?|without\\s+(?:any\\s+)?)(?:${DEFER_EN_SEVERITY_TERMS})(?:\\s+(?:issue|issues|bug|bugs|defect|defects|item|items|problem|problems))?(?![A-Za-z0-9])`,
  'gi'
);

const DEFER_ZH_NEGATED_SEVERITY_RE = new RegExp(
  `${DEFER_ZH_DOUBLE_NEG_LOOKBEHIND}(?:未发现|未發現|没有发现|沒有發現|并未发现|並未發現|暂未发现|暫未發現|不构成|不構成|不存在|非|无|無|不|没有|沒有|并非|並非)\\s*(?:任何\\s*)?(?:${DEFER_ZH_SEVERITY_TERMS})(?:\\s*(?:安全\\s*)?(?:问题|問題|缺陷))?(?!\\s*(?:安全\\s*漏\\s*洞|注\\s*入|漏\\s*洞|越\\s*权|越\\s*權|提\\s*权|提\\s*權))`,
  'gi'
);

// 2a. Generic severity-modified vulnerability absence (`no critical vulnerability`, `没有发现严重安全漏洞`, `未发现高危漏洞`):
//     Strictly limited to generic `vulnerability`/`安全漏洞`/`漏洞` — NEVER swallows concrete defects like `no critical auth bypass` or `无严重SQL注入`!
const DEFER_EN_NEGATED_GENERIC_VULN_RE = new RegExp(
  `${DEFER_EN_DOUBLE_NEG_LOOKBEHIND}(?<![A-Za-z0-9])(?:no\\s+(?:known\\s+|detected\\s+|found\\s+)?|without\\s+(?:any\\s+)?)(?:(?:critical|blocking|severe|high)\\s+)(?:security[\\s_-]+)?vulnerabilit(?:y|ies)${DEFER_EN_DEFENSE_LOOKAHEAD}(?![A-Za-z0-9])`,
  'gi'
);

const DEFER_ZH_NEGATED_GENERIC_VULN_RE = new RegExp(
  `${DEFER_ZH_DOUBLE_NEG_LOOKBEHIND}(?:未发现|未發現|没有发现|沒有發現|并未发现|並未發現|暂未发现|暫未發現|不存在|无|無|没有|沒有)\\s*(?:任何\\s*)?(?:严\\s*重|嚴\\s*重|高\\s*危)\\s*(?:安\\s*全\\s*)?漏\\s*洞${DEFER_ZH_DEFENSE_LOOKAHEAD}`,
  'gi'
);

// 2b. Absence-of-defect negation (`no XSS vulnerability`, `without data loss`, `未发现SQL注入漏洞`, `无SQL注入`):
//     No severity modifier allowed before concrete defects (`no critical auth bypass` & `无严重SQL注入` MUST stay blocked!);
//     NEVER strips when followed by defense/control words (`无XSS防护`, `without XSS sanitizer`, `no CSRF middleware`).
const DEFER_EN_NEGATED_DEFECT_RE = new RegExp(
  `${DEFER_EN_DOUBLE_NEG_LOOKBEHIND}(?<![A-Za-z0-9])(?:no\\s+(?:known\\s+|detected\\s+|found\\s+)?|without\\s+(?:any\\s+)?|not\\s+(?:a\\s+|an\\s+|any\\s+)?)(?:${DEFER_EN_DEFECT_TERMS})(?:\\s+(?:vulnerabilit(?:y|ies)|issue|issues|bug|bugs|defect|defects|risk|risks))?${DEFER_EN_DEFENSE_LOOKAHEAD}(?![A-Za-z0-9])`,
  'gi'
);

const DEFER_ZH_NEGATED_DEFECT_RE = new RegExp(
  `${DEFER_ZH_DOUBLE_NEG_LOOKBEHIND}(?:未发现|未發現|没有发现|沒有發現|并未发现|並未發現|暂未发现|暫未發現|不构成|不構成|不存在|无|無|没有|沒有)\\s*(?:任何\\s*)?(?:(?:${DEFER_ZH_DEFECT_TERMS})|(?<![A-Za-z0-9])(?:${DEFER_EN_DEFECT_TERMS})(?![A-Za-z0-9]))(?:\\s*(?:安全|注入)?(?:漏洞|风险|風險|问题|問題))?${DEFER_ZH_DEFENSE_LOOKAHEAD}`,
  'gi'
);

const DEFER_UNCERTAIN_CLAUSE_RE =
  /(?:是否|有无|有無)[^\n]{0,24}(?:未验证|未驗證|待验证|待驗證|待确认|待確認|未知|不确定|不確定)|(?:并未确认|並未確認|尚不确定|尚不確定|不能保证|不能保證|无法保证|無法保證)|(?:cannot|can't|unable\s+to)\s+(?:guarantee|confirm|verify|check|rule\s+out)/i;

const VALID_SPEC_GAP_NOTE_REGEX = /^UNSPECIFIED\s*[:：]\s*\S.{9,}/i;
const MAX_UNAPPROVED_DEFERRALS = 3;

export function isBlockingDeferItem(rawItem: string): boolean {
  // NFKC + strip ALL Unicode Format control chars (ZWSP, soft hyphen U+00AD, word joiner U+2060, LRM/RLM U+200E/F, BOM)
  const normalized = rawItem.normalize('NFKC').replace(/\p{Cf}/gu, '');
  const clauses = normalized
    .split(DEFER_CLAUSE_SPLIT_RE)
    .map((c) => c.trim())
    .filter(Boolean);

  for (const clause of clauses) {
    if (DEFER_UNCERTAIN_CLAUSE_RE.test(clause)) {
      if (DEFER_BLOCKING_PATTERN.test(clause)) {
        return true;
      }
      continue;
    }
    // Order: generic severity-modified vulnerability absence -> direct defect absence -> standalone severity qualifiers -> low severity
    const strippedNegated = clause
      .replace(DEFER_EN_NEGATED_GENERIC_VULN_RE, ' ')
      .replace(DEFER_ZH_NEGATED_GENERIC_VULN_RE, ' ')
      .replace(DEFER_EN_NEGATED_DEFECT_RE, ' ')
      .replace(DEFER_ZH_NEGATED_DEFECT_RE, ' ')
      .replace(DEFER_EN_NEGATED_SEVERITY_RE, ' ')
      .replace(DEFER_ZH_NEGATED_SEVERITY_RE, ' ')
      .replace(
        /(?:严\s*重|嚴\s*重)(?:程度|性|度|等级|等級|级别|級別)?\s*[:：]?\s*(?:低|轻|輕|微|一般)/g,
        ' '
      );
    if (DEFER_BLOCKING_PATTERN.test(strippedNegated)) {
      return true;
    }
  }
  return false;
}

function hasAnyDeltaSpecFile(changeDir: string): boolean {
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
    const currentSpecHash = computeChangeSpecHash(changeDir);
    const receiptSync = verifyProbeReceiptConsistency(projectRoot, changeDir, probe, config);
    const probeMatchesFp =
      receiptSync.ok &&
      Boolean(probe) &&
      probe?.codeFingerprint === fingerprint &&
      probe.caseCount >= 2 &&
      probe.assertionCount >= 2;
    const probePassed =
      probeMatchesFp &&
      probe?.exitCode === 0 &&
      (!probe.specHash || probe.specHash === currentSpecHash);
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
        `PROBE_EVIDENCE_REQUIRED: Strict-tier change "${changeId}" requires a fresh passing adversarial probe receipt matching code fingerprint \`${fingerprint}\` (run \`specrule probe ${changeId}\` after writing 2-4 probe cases under ${probeFileHint(probeLang)}).${pyNote}`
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

const REVIEWED_SNAPSHOT_FILE = '.reviewed-snapshot.json';
const SNAPSHOT_SKIP_DIRS = new Set([
  '.git',
  'node_modules',
  'dist',
  'build',
  'out',
  'coverage',
  '.next',
  '.nuxt',
  '.cache',
  '.turbo',
  '.parcel-cache',
  '.pytest_cache',
  '.mypy_cache',
  '.ruff_cache',
  '.venv',
  'venv',
  '__pycache__',
  'target',
  '.vscode',
  '.idea',
  '.agents',
  '.claude',
  '.codex',
  '.cursor',
  '.windsurf',
  '.cline',
  '.roo',
  '.kilocode',
  '.trae',
  '.zcode',
  '.continue',
  '.augment',
  '.opencode',
  '.qoder',
  '.codebuddy',
  '.lingma',
  '.amazonq',
  '.gemini',
  'specrule'
]);

const MAX_PROD_SNAPSHOT_BYTES = 256 * 1024;
const MAX_TEST_SNAPSHOT_BYTES = 4 * 1024 * 1024;

const SENSITIVE_CONFIG_REGEX =
  /^(?:\.github\/|\.husky\/|\.gitlab-ci\.ya?ml$|package\.json$|package-lock\.json$|pnpm-lock\.yaml$|yarn\.lock$|bun\.lockb?$|Dockerfile(?:\.[^/]+)?$|docker-compose[^/]*\.ya?ml$|Makefile$|tsconfig(?:\.[^/]+)?\.json$|vitest\.config\.[^/]+$|jest\.config\.[^/]+$|pyproject\.toml$|Cargo\.toml$|Cargo\.lock$|go\.mod$|go\.sum$)/i;

interface ReviewedWorkspaceSnapshot {
  version: 2;
  counterVersion: 2;
  artifactsFingerprint: string;
  livingSpecsHash: string;
  configHash: string;
  storesHash: string;
  specIndexHash: string;
  redReceiptPresent: boolean;
  redReceiptSha256: string | null;
  allowNoRedReasonAtReview?: string;
  prodFiles: Record<string, string>;
  testFiles: Record<
    string,
    {
      testCount: number;
      assertionCount: number;
      lineCount: number;
      skipCount?: number;
      blocks?: TestBlockSnapshot[];
    }
  >;
  sensitiveFiles: Record<string, string>;
  oversizedFiles: Record<string, { sha256: string; size: number; kind: 'prod' | 'test' | 'sensitive' }>;
}

const TEST_SKIP_MARKER_RE =
  /\b(?:it|test|describe|suite|context)\s*\.\s*(?:skip|only|todo|skipIf|runIf)\b|\b(?:xit|xtest|xdescribe|fit|ftest|fdescribe)\s*\(|\{\s*(?:skip|only|todo)\s*:\s*(?!false\b|0\b|null\b|undefined\b)|@(?:unittest\.skip(?:If|Unless)?|pytest\.mark\.(?:skip|skipif|xfail)|Disabled|Ignore)\b|^[ \t]*@(?:skip|skipIf|skipUnless|xfail)\b|\b(?:self\.skipTest|pytest\.(?:skip|xfail)|t\.Skip(?:Now|f)?)\s*\(|#\[\s*ignore\b|\[(?:Fact|Theory)\s*\([^\]]*\bSkip\s*=/gm;

function countTestSkipMarkers(content: string, relPath: string): number {
  const lower = relPath.toLowerCase();
  const style = lower.endsWith('.py') ? 'python' : 'c-family';
  // Strip comments AND string literal contents so string literals like `"it.skip"` never false-positive!
  const stripped = stripCommentsAndStrings(
    content.replace(/\r\n/g, '\n'),
    style,
    lower.endsWith('.rs')
  );
  const matches = stripped.match(TEST_SKIP_MARKER_RE);
  return matches ? matches.length : 0;
}

function hashFileOrMissing(absPath: string, missingTag: string): string {
  if (!fs.existsSync(absPath)) {
    return crypto.createHash('sha256').update(missingTag).digest('hex').slice(0, 16);
  }
  try {
    const raw = fs.readFileSync(absPath);
    return crypto.createHash('sha256').update(raw).digest('hex').slice(0, 16);
  } catch {
    return crypto.createHash('sha256').update(`UNREADABLE:${missingTag}`).digest('hex').slice(0, 16);
  }
}

function hashDirectoryTree(rootDir: string, emptyTag: string, extraFiles: string[] = []): string {
  const hash = crypto.createHash('sha256');
  const files: string[] = [];
  if (fs.existsSync(rootDir)) {
    const walk = (dir: string) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const abs = path.join(dir, entry.name);
        if (entry.isDirectory()) walk(abs);
        else if (entry.isFile()) files.push(abs);
      }
    };
    walk(rootDir);
  }
  for (const extra of extraFiles) {
    if (fs.existsSync(extra) && fs.statSync(extra).isFile()) {
      files.push(extra);
    }
  }
  if (files.length === 0) {
    return hash.update(emptyTag).digest('hex').slice(0, 16);
  }
  files.sort((a, b) => toPosixPath(a).localeCompare(toPosixPath(b)));
  for (const abs of files) {
    const rel = toPosixPath(path.relative(path.dirname(rootDir), abs));
    const buf = fs.readFileSync(abs);
    hash.update(`${rel}\0`);
    hash.update(buf);
    hash.update('\0');
  }
  return hash.digest('hex').slice(0, 16);
}

function computeLivingSpecsHash(projectRoot: string): string {
  return hashDirectoryTree(getLivingSpecsDir(projectRoot), 'EMPTY_LIVING_SPECS');
}

function computeStoresHash(projectRoot: string): string {
  const srRoot = getSpecRuleRoot(projectRoot);
  return hashDirectoryTree(
    path.join(srRoot, '.stores'),
    'EMPTY_STORES',
    [path.join(srRoot, 'stores.lock')]
  );
}

function readRedReceiptIntegrity(changeDir: string): { present: boolean; sha256: string | null } {
  const redPath = path.join(changeDir, '.red-receipt.json');
  if (!fs.existsSync(redPath)) {
    return { present: false, sha256: null };
  }
  try {
    const sha = crypto.createHash('sha256').update(fs.readFileSync(redPath)).digest('hex');
    return { present: true, sha256: sha };
  } catch {
    return { present: true, sha256: null };
  }
}

function collectWorkspaceSnapshot(
  projectRoot: string,
  changeId?: string
): ReviewedWorkspaceSnapshot {
  const prodFiles: Record<string, string> = {};
  const testFiles: Record<
    string,
    {
      testCount: number;
      assertionCount: number;
      lineCount: number;
      skipCount?: number;
      blocks?: TestBlockSnapshot[];
    }
  > = {};
  const sensitiveFiles: Record<string, string> = {};
  const oversizedFiles: Record<string, { sha256: string; size: number; kind: 'prod' | 'test' | 'sensitive' }> = {};

  const walk = (currentDir: string) => {
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(currentDir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (entry.isDirectory()) {
        if (SNAPSHOT_SKIP_DIRS.has(entry.name)) continue;
        walk(path.join(currentDir, entry.name));
      } else if (entry.isFile()) {
        const abs = path.join(currentDir, entry.name);
        const rel = toPosixPath(path.relative(projectRoot, abs));
        try {
          const stat = fs.statSync(abs);
          const isSensitive = SENSITIVE_CONFIG_REGEX.test(rel);
          const isTest = isTestSourcePath(rel);
          const isProd = !isTest && isProductionSourcePath(rel);

          if (isSensitive) {
            const sha = crypto.createHash('sha256').update(fs.readFileSync(abs)).digest('hex');
            sensitiveFiles[rel] = sha;
            if (stat.size > MAX_PROD_SNAPSHOT_BYTES) {
              oversizedFiles[rel] = { sha256: sha, size: stat.size, kind: 'sensitive' };
            }
          }

          if (isTest) {
            if (stat.size > MAX_TEST_SNAPSHOT_BYTES) {
              const sha = crypto.createHash('sha256').update(fs.readFileSync(abs)).digest('hex');
              oversizedFiles[rel] = { sha256: sha, size: stat.size, kind: 'test' };
            } else {
              const content = fs.readFileSync(abs, 'utf8');
              testFiles[rel] = {
                testCount: countTestCases(content, rel),
                assertionCount: countAssertionsInTestContent(content),
                lineCount: content.split(/\r?\n/).length,
                skipCount: countTestSkipMarkers(content, rel),
                blocks: extractTestBlocks(content)
              };
            }
          } else if (isProd) {
            if (stat.size > MAX_PROD_SNAPSHOT_BYTES) {
              const sha = crypto.createHash('sha256').update(fs.readFileSync(abs)).digest('hex');
              oversizedFiles[rel] = { sha256: sha, size: stat.size, kind: 'prod' };
            } else {
              prodFiles[rel] = fs.readFileSync(abs, 'utf8');
            }
          }
        } catch {
          // Ignore unreadable file
        }
      }
    }
  };

  walk(projectRoot);
  const changeDir = changeId ? getChangeDir(projectRoot, changeId) : null;
  const redInfo = changeDir ? readRedReceiptIntegrity(changeDir) : { present: false, sha256: null };
  let allowNoRedReasonAtReview = '';
  if (changeDir && changeId && fs.existsSync(path.join(changeDir, CHANGE_META_FILE))) {
    try {
      allowNoRedReasonAtReview =
        readChangeMetadata(changeDir, changeId).redEvidence?.allowNoRedReason?.trim() ?? '';
    } catch {
      allowNoRedReasonAtReview = '';
    }
  }
  const srRoot = getSpecRuleRoot(projectRoot);
  return {
    version: 2,
    counterVersion: 2,
    artifactsFingerprint: changeId ? computeArtifactsFingerprint(projectRoot, changeId) : '',
    livingSpecsHash: computeLivingSpecsHash(projectRoot),
    configHash: hashFileOrMissing(path.join(srRoot, 'config.yaml'), 'MISSING_CONFIG'),
    storesHash: computeStoresHash(projectRoot),
    specIndexHash: hashFileOrMissing(path.join(srRoot, 'spec-index.json'), 'MISSING_SPEC_INDEX'),
    redReceiptPresent: redInfo.present,
    redReceiptSha256: redInfo.sha256,
    allowNoRedReasonAtReview,
    prodFiles,
    testFiles,
    sensitiveFiles,
    oversizedFiles
  };
}

function saveReviewedWorkspaceSnapshot(projectRoot: string, changeDir: string): void {
  try {
    const changeId = path.basename(changeDir);
    const snap = collectWorkspaceSnapshot(projectRoot, changeId);
    writeFileAtomically(
      path.join(changeDir, REVIEWED_SNAPSHOT_FILE),
      JSON.stringify(snap)
    );
  } catch {
    // Best-effort snapshot
  }
}

export interface RefreshReviewResult {
  changeId: string;
  changedProdFiles: string[];
  changedProdLines: number;
  refreshCount: number;
  fingerprint: string;
  artifactsFingerprint: string;
  evidencePath: string;
}

const MAX_POST_REVIEW_REFRESH_FILES = 2;
const MAX_POST_REVIEW_REFRESH_LINES = 40;
const MAX_POST_REVIEW_REFRESH_COUNT = 1;

/**
 * CLI-enforced post-review IMPORTANT fix re-bind (`specrule verify <id> --refresh-review`).
 * Enforces ALL 6 hard gates:
 * 1. Prior review PASS with 0 blocking failures;
 * 2. Used at most ONCE per change (`refreshCount < 1`);
 * 3. Strictly banned on `strict`-tier or `riskFloor === 'strict'` changes;
 * 4. Post-review production diff <= 2 files AND <= 40 changed lines, with ZERO strict risk hits;
 * 5. Zero deleted test files and zero dropped test cases (`it`/`test` count must not shrink);
 * 6. Fresh passing `verify` fingerprint + audit entry recorded in `evidence.md`.
 */
export function refreshReviewAfterImportantFix(
  projectRoot: string,
  changeId: string,
  newCodeFingerprint: string,
  verifyContext?: { timestamp?: string; tasksSnapshot?: string | null; evidenceEntry?: string }
): RefreshReviewResult {
  const changeDir = getChangeDir(projectRoot, changeId);
  if (!fs.existsSync(changeDir)) {
    throw new SpecRuleError('CHANGE_NOT_FOUND', `Change "${changeId}" not found.`);
  }

  const config = loadConfig(projectRoot);
  const meta = readChangeMetadata(changeDir, changeId);
  const prev = meta.review;

  // Gate 1: Prior review must exist and have passed
  const priorPassed =
    Boolean(prev) &&
    prev?.stage1 !== 'fail' &&
    prev?.stage2 === 'pass' &&
    (meta.mode === 'quick'
      ? prev.stage1 === 'skipped' || prev.stage1 === 'pass'
      : prev.stage1 === 'pass');
  if (!priorPassed || !prev) {
    throw new SpecRuleError(
      'REVIEW_REFRESH_DENIED',
      `REVIEW_REFRESH_DENIED: Change "${changeId}" has no prior passing review to refresh. Complete a review first.`
    );
  }

  // Gate 2: Max 1 refresh per change
  const usedCount = prev.refreshCount ?? 0;
  if (usedCount >= MAX_POST_REVIEW_REFRESH_COUNT) {
    throw new SpecRuleError(
      'REVIEW_REFRESH_DENIED',
      `REVIEW_REFRESH_DENIED: Post-review refresh already used (${usedCount}/${MAX_POST_REVIEW_REFRESH_COUNT}) for "${changeId}". Run a fresh review instead.`
    );
  }

  // Gate 3: Strictly banned on strict tier or strict risk floor
  const plan = computeReviewPlan(projectRoot, changeId);
  if (
    plan.computedTier === 'strict' ||
    plan.riskFloor === 'strict' ||
    prev.tier === 'strict' ||
    prev.computedTier === 'strict'
  ) {
    throw new SpecRuleError(
      'REVIEW_REFRESH_DENIED',
      `REVIEW_REFRESH_DENIED: --refresh-review is strictly forbidden on strict-tier / high-risk changes ("${changeId}"). Re-run blind review instead.`
    );
  }

  // Gate 4: Exact v2 post-review snapshot comparison (reject legacy v1 snapshots without counterVersion 2)
  const snapPath = path.join(changeDir, REVIEWED_SNAPSHOT_FILE);
  if (!fs.existsSync(snapPath)) {
    throw new SpecRuleError(
      'REVIEW_REFRESH_DENIED',
      `REVIEW_REFRESH_DENIED: No post-review snapshot found for "${changeId}". Record a fresh review before using --refresh-review.`
    );
  }

  let priorSnapRaw: Partial<ReviewedWorkspaceSnapshot>;
  try {
    priorSnapRaw = JSON.parse(
      fs.readFileSync(snapPath, 'utf8')
    ) as Partial<ReviewedWorkspaceSnapshot>;
  } catch {
    throw new SpecRuleError(
      'REVIEW_REFRESH_DENIED',
      `REVIEW_REFRESH_DENIED: Corrupt post-review snapshot for "${changeId}". Re-run full review.`
    );
  }
  if (
    priorSnapRaw.version !== 2 ||
    priorSnapRaw.counterVersion !== 2 ||
    typeof priorSnapRaw.configHash !== 'string' ||
    typeof priorSnapRaw.storesHash !== 'string' ||
    typeof priorSnapRaw.specIndexHash !== 'string' ||
    !priorSnapRaw.sensitiveFiles ||
    !priorSnapRaw.oversizedFiles
  ) {
    throw new SpecRuleError(
      'REVIEW_REFRESH_DENIED',
      `REVIEW_REFRESH_DENIED: Legacy or incomplete review snapshot detected for "${changeId}" (lacks v2 integrity hashes). Re-run full review to refresh snapshot.`
    );
  }
  const priorSnap = priorSnapRaw as ReviewedWorkspaceSnapshot;
  const currentSnap = collectWorkspaceSnapshot(projectRoot, changeId);

  // Gate 4b: Spec artifacts, living specs, config.yaml, .stores/, spec-index.json & sensitive CI/config files MUST be unchanged
  const currentArtifactsFp = currentSnap.artifactsFingerprint;
  if (
    (prev.artifactsFingerprint && prev.artifactsFingerprint !== currentArtifactsFp) ||
    (priorSnap.artifactsFingerprint && priorSnap.artifactsFingerprint !== currentArtifactsFp)
  ) {
    throw new SpecRuleError(
      'REVIEW_REFRESH_DENIED',
      `REVIEW_REFRESH_DENIED: Change spec/proposal artifacts changed after review (${prev.artifactsFingerprint ?? priorSnap.artifactsFingerprint} -> ${currentArtifactsFp}). Re-run Stage 1 & Stage 2 review.`
    );
  }
  if (priorSnap.livingSpecsHash && priorSnap.livingSpecsHash !== currentSnap.livingSpecsHash) {
    throw new SpecRuleError(
      'REVIEW_REFRESH_DENIED',
      `REVIEW_REFRESH_DENIED: Living specs under specrule/specs/ changed after review (${priorSnap.livingSpecsHash} -> ${currentSnap.livingSpecsHash}). Re-run full review.`
    );
  }
  if (priorSnap.configHash !== currentSnap.configHash) {
    throw new SpecRuleError(
      'REVIEW_REFRESH_DENIED',
      `REVIEW_REFRESH_DENIED: specrule/config.yaml changed after review. Config edits disqualify --refresh-review; re-run full review.`
    );
  }
  if (priorSnap.storesHash !== currentSnap.storesHash) {
    throw new SpecRuleError(
      'REVIEW_REFRESH_DENIED',
      `REVIEW_REFRESH_DENIED: Read-only external stores (specrule/.stores/ or stores.lock) changed after review. Re-run full review.`
    );
  }
  if (priorSnap.specIndexHash !== currentSnap.specIndexHash) {
    throw new SpecRuleError(
      'REVIEW_REFRESH_DENIED',
      `REVIEW_REFRESH_DENIED: specrule/spec-index.json changed after review. Re-run full review.`
    );
  }

  // Block ANY add/delete/modification of sensitive CI/hooks/build/lock files (.github/, .husky/, package.json, etc.)
  const allSensitiveKeys = new Set([
    ...Object.keys(priorSnap.sensitiveFiles),
    ...Object.keys(currentSnap.sensitiveFiles)
  ]);
  for (const rel of Array.from(allSensitiveKeys).sort()) {
    if (priorSnap.sensitiveFiles[rel] !== currentSnap.sensitiveFiles[rel]) {
      throw new SpecRuleError(
        'REVIEW_REFRESH_DENIED',
        `REVIEW_REFRESH_DENIED: Sensitive workflow/hook/build config "${rel}" was added, deleted, or modified after review. Full review is required.`
      );
    }
  }

  // Block ANY add/delete/modification of oversized (>256KB prod / >4MB test) files so size caps can NEVER bypass limits
  const allOversizedKeys = new Set([
    ...Object.keys(priorSnap.oversizedFiles),
    ...Object.keys(currentSnap.oversizedFiles)
  ]);
  for (const rel of Array.from(allOversizedKeys).sort()) {
    const before = priorSnap.oversizedFiles[rel];
    const after = currentSnap.oversizedFiles[rel];
    if (!before || !after || before.sha256 !== after.sha256) {
      throw new SpecRuleError(
        'REVIEW_REFRESH_DENIED',
        `REVIEW_REFRESH_DENIED: Oversized ${after?.kind ?? before?.kind ?? 'source'} file "${rel}" was added, deleted, or modified after review (cannot bound diff safely). Re-run full review.`
      );
    }
  }

  // Gate 4c: Scenario traceability & TDD RED receipt integrity MUST stay intact
  const traceability = scanScenarioTraceability(projectRoot, changeId);
  const missingScenarioIds = [...traceability.unmappedIds, ...traceability.skippedIds];
  if (traceability.explicitIds.length > 0 && missingScenarioIds.length > 0) {
    throw new SpecRuleError(
      'REVIEW_REFRESH_DENIED',
      `REVIEW_REFRESH_DENIED: Unmapped or skipped spec scenario(s) detected after review (${missingScenarioIds.join(', ')}). Restore test tags or re-run full review.`
    );
  }
  if (priorSnap.redReceiptPresent) {
    if (!currentSnap.redReceiptPresent) {
      throw new SpecRuleError(
        'REVIEW_REFRESH_DENIED',
        `REVIEW_REFRESH_DENIED: TDD RED receipt (.red-receipt.json) was deleted after review. Deleting RED evidence disqualifies --refresh-review.`
      );
    }
    if (
      priorSnap.redReceiptSha256 &&
      currentSnap.redReceiptSha256 !== priorSnap.redReceiptSha256
    ) {
      throw new SpecRuleError(
        'REVIEW_REFRESH_DENIED',
        `REVIEW_REFRESH_DENIED: TDD RED receipt (.red-receipt.json) was modified after review. Re-run full review.`
      );
    }
  }
  let preReviewWaiverCarried = false;
  if (meta.mode === 'full' && config.workflow.requireTdd !== false) {
    const redCheck = verifyRedReceiptAtGreen(projectRoot, changeId);
    // Legacy snapshots lacking `allowNoRedReasonAtReview` fail-closed as unwaived ('').
    const priorWaiver =
      typeof priorSnap.allowNoRedReasonAtReview === 'string'
        ? priorSnap.allowNoRedReasonAtReview.trim()
        : '';
    const currentWaiver = meta.redEvidence?.allowNoRedReason?.trim() ?? '';
    if (priorWaiver !== currentWaiver) {
      throw new SpecRuleError(
        'REVIEW_REFRESH_DENIED',
        `REVIEW_REFRESH_DENIED: TDD RED waiver (--allow-no-red) was added, removed, or modified after review. Re-run full review.`
      );
    }
    // Allow carrying forward ONLY a waiver that ALREADY existed & was approved at review time
    // (with untouched .red-receipt.json SHA-256 and Gate 5 proving zero test/assertion shrinkage
    // and zero newly added skip/only/xfail markers).
    const hasPreReviewWaiver = priorWaiver.length > 0 && currentWaiver === priorWaiver;
    preReviewWaiverCarried = hasPreReviewWaiver;
    if (!hasPreReviewWaiver && (priorSnap.redReceiptPresent || redCheck.present) && !redCheck.valid) {
      throw new SpecRuleError(
        'REVIEW_REFRESH_DENIED',
        `REVIEW_REFRESH_DENIED: TDD RED->GREEN conservation check failed after review (${redCheck.reason || 'RED receipt invalid'}). Restore RED assertions or re-run full review.`
      );
    }
  }

  // Gate 4d: Living-spec contract integrity & read-only specrule-forbid guardrails
  const contractIntegrity = checkLivingContractIntegrity(projectRoot, plan.productionFiles, {
    changeId
  });
  if (!contractIntegrity.ok) {
    throw new SpecRuleError(
      'REVIEW_REFRESH_DENIED',
      `REVIEW_REFRESH_DENIED: Living contract integrity failed (${contractIntegrity.violations.map((v) => v.message).join(' | ')}).`
    );
  }
  const guardrailCheck = checkForbidGuardrails(projectRoot, plan.productionFiles, {
    changeId,
    baseSha: meta.baseSha,
    baseTree: meta.baseTree,
    mergedCommits: meta.mergedCommits
  });
  if (!guardrailCheck.ok) {
    throw new SpecRuleError(
      'REVIEW_REFRESH_DENIED',
      `REVIEW_REFRESH_DENIED: Guardrail violation detected (${guardrailCheck.violations.map((v) => v.message).join(' | ')}).`
    );
  }

  // Gate 5: Check deleted, shrunk, or assertion-weakened tests using unified 8-language countTestCases
  for (const [testRel, priorStats] of Object.entries(priorSnap.testFiles)) {
    const cur = currentSnap.testFiles[testRel];
    if (!cur) {
      throw new SpecRuleError(
        'REVIEW_REFRESH_DENIED',
        `REVIEW_REFRESH_DENIED: Test file "${testRel}" was deleted after review. Deleting tests disqualifies --refresh-review.`
      );
    }
    if (cur.testCount < priorStats.testCount) {
      throw new SpecRuleError(
        'REVIEW_REFRESH_DENIED',
        `REVIEW_REFRESH_DENIED: Test count in "${testRel}" decreased (${priorStats.testCount} -> ${cur.testCount}). Removing tests disqualifies --refresh-review.`
      );
    }
    if (
      typeof priorStats.assertionCount === 'number' &&
      cur.assertionCount < priorStats.assertionCount
    ) {
      throw new SpecRuleError(
        'REVIEW_REFRESH_DENIED',
        `REVIEW_REFRESH_DENIED: Assertion count in "${testRel}" decreased (${priorStats.assertionCount} -> ${cur.assertionCount}). Weakening test assertions disqualifies --refresh-review.`
      );
    }
    const priorSkips = typeof priorStats.skipCount === 'number' ? priorStats.skipCount : 0;
    const curSkips = typeof cur.skipCount === 'number' ? cur.skipCount : 0;
    if (curSkips > priorSkips) {
      throw new SpecRuleError(
        'REVIEW_REFRESH_DENIED',
        `REVIEW_REFRESH_DENIED: New skipped/only/xfail test marker(s) added in "${testRel}" after review (${priorSkips} -> ${curSkips}). Re-run full review.`
      );
    }
    // Conserve every reviewed test block verbatim or via strict append-only extension
    // (blocks equal-line assertion neutering like `assert(true)`, early `return;`, or `if (false)` wrappers!)
    if (Array.isArray(priorStats.blocks) && priorStats.blocks.length > 0) {
      const nowBlocks = cur.blocks ?? [];
      const origById = new Map<string, TestBlockSnapshot[]>();
      for (const b of priorStats.blocks) {
        const list = origById.get(b.id) ?? [];
        list.push(b);
        origById.set(b.id, list);
      }
      const nowById = new Map<string, TestBlockSnapshot[]>();
      for (const b of nowBlocks) {
        const list = nowById.get(b.id) ?? [];
        list.push(b);
        nowById.set(b.id, list);
      }
      for (const [blockId, origList] of origById.entries()) {
        const nowList = nowById.get(blockId) ?? [];
        if (nowList.length < origList.length) {
          throw new SpecRuleError(
            'REVIEW_REFRESH_DENIED',
            `REVIEW_REFRESH_DENIED: Reviewed test block "${testRel}::${blockId}" was removed or renamed after review. Re-run full review.`
          );
        }
        for (let idx = 0; idx < origList.length; idx++) {
          const origBlock = origList[idx]!;
          const nowBlock = nowList[idx]!;
          if (nowBlock.normalizedBody === origBlock.normalizedBody) continue;
          if (!isStrictAppendOnlyBlockConserved(origBlock, nowBlock)) {
            throw new SpecRuleError(
              'REVIEW_REFRESH_DENIED',
              `REVIEW_REFRESH_DENIED: Reviewed test block "${testRel}::${blockId}" was modified or neutered after review. Re-run full review.`
            );
          }
          const origTokens =
            origBlock.assertionTokens ?? extractAssertionTokens(origBlock.normalizedBody);
          const nowTokens =
            nowBlock.assertionTokens ?? extractAssertionTokens(nowBlock.normalizedBody);
          if (origTokens.length > 0) {
            const pool = [...nowTokens];
            for (const tok of origTokens) {
              const found = pool.indexOf(tok);
              if (found === -1) {
                throw new SpecRuleError(
                  'REVIEW_REFRESH_DENIED',
                  `REVIEW_REFRESH_DENIED: Reviewed assertion(s) in "${testRel}::${blockId}" were altered or weakened after review. Re-run full review.`
                );
              }
              pool.splice(found, 1);
            }
          }
        }
      }
    }
  }
  for (const [testRel, cur] of Object.entries(currentSnap.testFiles)) {
    if (priorSnap.testFiles[testRel]) continue;
    const curSkips = typeof cur.skipCount === 'number' ? cur.skipCount : 0;
    if (curSkips > 0) {
      throw new SpecRuleError(
        'REVIEW_REFRESH_DENIED',
        `REVIEW_REFRESH_DENIED: Newly added test file "${testRel}" contains skipped/only/xfail marker(s) (${curSkips}). Re-run full review.`
      );
    }
  }

  // Compute exact post-review production file & line delta
  const allProdKeys = new Set([
    ...Object.keys(priorSnap.prodFiles),
    ...Object.keys(currentSnap.prodFiles)
  ]);
  const changedProdFiles: string[] = [];
  let changedProdLines = 0;

  for (const rel of Array.from(allProdKeys).sort()) {
    const before = priorSnap.prodFiles[rel] ?? '';
    const after = currentSnap.prodFiles[rel] ?? '';
    if (before === after) continue;

    changedProdFiles.push(rel);
    const ops = computeLineDiff(before, after);
    const addedLines: string[] = [];
    for (const op of ops) {
      if (op.type === 'add') {
        changedProdLines++;
        addedLines.push(op.text);
      } else if (op.type === 'remove') {
        changedProdLines++;
      }
    }

    if (
      hasStrictRiskSignal(rel, addedLines.join('\n'), config.workflow.riskGlobs ?? [])
    ) {
      throw new SpecRuleError(
        'REVIEW_REFRESH_DENIED',
        `REVIEW_REFRESH_DENIED: Post-review edit in "${rel}" introduces high-risk / strict security signal. Full blind re-review is required.`
      );
    }
  }

  if (changedProdFiles.length > MAX_POST_REVIEW_REFRESH_FILES) {
    throw new SpecRuleError(
      'REVIEW_REFRESH_DENIED',
      `REVIEW_REFRESH_DENIED: Post-review edit touched ${changedProdFiles.length} production files (limit <= ${MAX_POST_REVIEW_REFRESH_FILES}: ${changedProdFiles.join(', ')}). Re-run full review.`
    );
  }
  if (changedProdLines > MAX_POST_REVIEW_REFRESH_LINES) {
    throw new SpecRuleError(
      'REVIEW_REFRESH_DENIED',
      `REVIEW_REFRESH_DENIED: Post-review edit changed ${changedProdLines} production lines (limit <= ${MAX_POST_REVIEW_REFRESH_LINES}). Re-run full review.`
    );
  }

  // Gate 6: All checks passed -> atomically commit verification + refreshed review + v2 snapshot
  const now = verifyContext?.timestamp ?? new Date().toISOString();
  const nextRefreshCount = usedCount + 1;
  const latestMeta = readChangeMetadata(changeDir, changeId);
  latestMeta.verifiedAt = now;
  latestMeta.verifiedFingerprint = newCodeFingerprint;
  if (verifyContext?.tasksSnapshot) {
    latestMeta.verifiedTasksSnapshot = verifyContext.tasksSnapshot;
  }
  latestMeta.review = {
    ...prev,
    fingerprint: newCodeFingerprint,
    artifactsFingerprint: currentArtifactsFp,
    refreshCount: nextRefreshCount,
    postReviewFix: true,
    updatedAt: now
  };
  latestMeta.updatedAt = now;
  writeFileAtomically(
    path.join(changeDir, CHANGE_META_FILE),
    YAML.stringify(latestMeta, { indent: 2 })
  );
  saveReviewedWorkspaceSnapshot(projectRoot, changeDir);

  const evidencePath = path.join(changeDir, 'evidence.md');
  const auditLines = [
    '',
    `### Post-Review Fix Refresh (${nextRefreshCount}/${MAX_POST_REVIEW_REFRESH_COUNT}) — ${now}`,
    `- Re-bound Review Fingerprint: \`${newCodeFingerprint}\` (Artifacts FP: \`${currentArtifactsFp}\`)`,
    `- Bounded Post-Review Diff: ${changedProdFiles.length} prod file(s) (${changedProdFiles.join(', ') || 'docs/tests only'}), ${changedProdLines} changed prod line(s)`,
    `- Guardrails Verified: prior PASS, unchanged spec/living-spec/config/stores/index/sensitive hashes, 100% scenario traceability, ${preReviewWaiverCarried ? 'unchanged pre-review RED waiver + intact receipt' : 'intact RED receipt'}, non-strict tier, zero strict risk hits, zero deleted/shrunk/weakened/skipped tests (8-language), fresh \`verify\` PASS.`
  ].join('\n');

  const combinedNewBlock = verifyContext?.evidenceEntry
    ? `${verifyContext.evidenceEntry.trimEnd()}\n${auditLines}\n`
    : `${auditLines}\n`;

  if (fs.existsSync(evidencePath)) {
    const existing = fs.readFileSync(evidencePath, 'utf8');
    writeFileAtomically(evidencePath, `${existing.trimEnd()}\n${combinedNewBlock}`);
  } else {
    writeFileAtomically(
      evidencePath,
      `# Verification Evidence: ${changeId}\n${combinedNewBlock}`
    );
  }

  return {
    changeId,
    changedProdFiles,
    changedProdLines,
    refreshCount: nextRefreshCount,
    fingerprint: newCodeFingerprint,
    artifactsFingerprint: currentArtifactsFp,
    evidencePath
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
  options: {
    capability?: string;
    lang?: ResolvedLanguage;
    noTasks?: boolean;
    escalatedFromQuick?: boolean;
  } = {}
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

  const existingCaps = listDeltaSpecCapabilities(changeDir);
  const resolvedCap =
    existingCaps.length === 0
      ? resolveSafeCapabilitySpecDir(changeDir, options.capability, changeId)
      : null;

  const lang: ResolvedLanguage = options.lang ?? 'en';
  const proposalPath = path.join(changeDir, 'proposal.md');
  if (!fs.existsSync(proposalPath)) {
    writeFileAtomically(
      proposalPath,
      renderProposalTemplate(changeId, meta.title, 'full', lang)
    );
    createdFiles.push(proposalPath);
  }

  if (!options.noTasks) {
    const tasksPath = path.join(changeDir, 'tasks.md');
    if (!fs.existsSync(tasksPath)) {
      writeFileAtomically(tasksPath, renderTasksTemplate(changeId, meta.title, lang));
      createdFiles.push(tasksPath);
    }
  }

  if (existingCaps.length === 0 && resolvedCap) {
    const { capability, specDir } = resolvedCap;
    const specPath = path.join(specDir, 'spec.md');
    const microSpecPath = path.join(changeDir, 'spec.md');
    const migrated = fs.existsSync(microSpecPath)
      ? buildMigratedDeltaFromQuickSpec(
          capability,
          meta.title,
          fs.readFileSync(microSpecPath, 'utf8')
        )
      : null;
    writeFileAtomically(specPath, migrated ?? renderDeltaSpecTemplate(capability, lang));
    createdFiles.push(specPath);
  }

  const previousMode = meta.mode;
  const now = new Date().toISOString();
  meta.mode = 'full';
  meta.updatedAt = now;
  if (options.escalatedFromQuick && previousMode === 'quick') {
    meta.escalatedFromQuick = true;
    meta.escalatedFromQuickAt = now;
  }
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
  /**
   * When true (CLI non-TTY invocations), strict-tier changes MUST have a genuine passing
   * probe receipt and cannot be closed via self-declared degraded/override/spec-gap metadata.
   */
  enforceNonTtyStrictSeal?: boolean;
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
  postArchiveValidation?: {
    valid: boolean;
    errors: string[];
  };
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
      const receiptSync = verifyProbeReceiptConsistency(projectRoot, changeDir, probe, config);
      const currentSpecHash = computeChangeSpecHash(changeDir);
      const probeMatchesFp =
        receiptSync.ok &&
        Boolean(probe) &&
        probe?.codeFingerprint === currentFingerprint &&
        probe.caseCount >= 2 &&
        probe.assertionCount >= 2;
      const probePassed =
        probeMatchesFp &&
        probe?.exitCode === 0 &&
        (!probe.specHash || probe.specHash === currentSpecHash);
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
  let targetArchiveDir = path.join(archiveRoot, `${datePrefix}-${changeId}`);
  if (fs.existsSync(targetArchiveDir)) {
    let suffix = 2;
    while (fs.existsSync(path.join(archiveRoot, `${datePrefix}-${changeId}-${suffix}`))) {
      suffix++;
    }
    targetArchiveDir = path.join(archiveRoot, `${datePrefix}-${changeId}-${suffix}`);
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
    const snapshots =
      plannedWrites.length > 0
        ? applySpecWritesWithBackup(projectRoot, changeId, plannedWrites, true)
        : [];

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
      writeFileAtomically(
        path.join(changeDir, CHANGE_META_FILE),
        YAML.stringify(meta, { indent: 2 })
      );

      // Update active living-spec radar index (`specrule/spec-index.json`) before moving changeDir
      if (plannedWrites.length > 0) {
        try {
          updateSpecIndex(projectRoot, {
            changeId,
            capabilities: plannedWrites.map((w) => w.capability),
            summary: meta.title,
            explicitPaths: meta.affects,
            changeDir,
            mergedCommits: meta.mergedCommits
          });
        } catch {
          // Non-fatal index update
        }
      }

      // Clean up ephemeral review helpers (.probes/, .reviewed-snapshot.json, .close-warned) before archiving
      const probesDir = path.join(changeDir, '.probes');
      if (fs.existsSync(probesDir)) {
        fs.rmSync(probesDir, { recursive: true, force: true });
      }
      for (const tempFile of [REVIEWED_SNAPSHOT_FILE, '.close-warned']) {
        const absTemp = path.join(changeDir, tempFile);
        if (fs.existsSync(absTemp)) {
          fs.rmSync(absTemp, { force: true });
        }
      }

      fs.mkdirSync(archiveRoot, { recursive: true });
      fs.renameSync(changeDir, targetArchiveDir);
      deleteChangeBaselineAnchor(projectRoot, changeId);
    } catch (err) {
      // Automatically roll back living spec updates if rename/move fails (e.g. Windows EBUSY)
      rollbackSpecWrites(snapshots);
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
    try {
      updateSpecIndex(projectRoot, {
        changeId,
        capabilities: plannedWrites.map((w) => w.capability),
        summary: meta.title,
        explicitPaths: meta.affects,
        changeDir,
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
