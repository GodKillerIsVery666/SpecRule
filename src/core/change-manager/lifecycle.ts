import fs from 'node:fs';
import path from 'node:path';
import YAML from 'yaml';
import type {
  ChangeMetadata,
  ChangePhase,
  ChangeSummary,
  EvidenceStatus,
  ResolvedLanguage,
  WorkflowMode
} from '../../types.js';
import { writeFileAtomically } from '../atomic-fs.js';
import { loadConfig } from '../config.js';
import { SpecRuleError } from '../errors.js';
import { computeArtifactsFingerprint, computeWorkspaceFingerprint } from '../fingerprint.js';
import { captureChangeBaselineAnchor, deleteChangeBaselineAnchor, resolveGitProjectContext } from '../git-commits.js';
import { maskMarkdownFencedCodeBlocks, stripHtmlCommentsOutsideCode } from '../markdown-fence.js';
import {
  CHANGE_META_FILE,
  getArchiveDir,
  getChangeDir,
  getChangesDir,
  getLivingSpecsDir,
  isValidChangeId,
  sanitizeCapabilityName,
  slugifyChangeId,
  toPosixPath
} from '../paths.js';
import { computeChangeSpecHash, detectProjectProbeLang, probeFileHint, verifyProbeReceiptConsistency } from '../probe-runner.js';
import { compareReviewTier, computeReviewPlan, isHostPytestAvailable, PYTHON_NO_PYTEST_PROBE_HINT } from '../review-planner.js';
import { parseEvidenceStatus, parseLivingSpec, parseTasks } from '../spec-parser.js';
import {
  renderDeltaSpecTemplate,
  renderProposalTemplate,
  renderQuickMicroSpecTemplate,
  renderTasksTemplate
} from '../templates.js';
import { listDeltaSpecCapabilities, readChangeMetadata } from '../validator.js';
import {
  checkChangeTouchGlobsConflict,
  inspectChangeActiveWorktrees,
  isCurrentProjectInsideChangeWorktree,
  normalizeGlob,
  removeChangeWorktree
} from '../worktree-manager.js';
import {
  hasValidIsoDatePrefix,
  listActiveChangeIds,
  listArchivedChangeIds
} from './change-ids.js';
import type {
  AbandonChangeResult,
  AbandonCleanedWorktreeRecord,
  CreateChangeOptions,
  CreateChangeResult,
  LivingSpecSummary
} from './types.js';

export { listActiveChangeIds, listArchivedChangeIds };

export function resolveSafeCapabilitySpecDir(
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
export function buildMigratedDeltaFromQuickSpec(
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
    const livingSpecPath = path.join(getLivingSpecsDir(projectRoot), capability, 'spec.md');
    const existingLivingSpecRel = fs.existsSync(livingSpecPath)
      ? `specrule/specs/${capability}/spec.md`
      : undefined;
    fs.writeFileSync(
      specPath,
      renderDeltaSpecTemplate(capability, options.lang, { existingLivingSpecRel }),
      'utf8'
    );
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
  const baseAbandonName = hasValidIsoDatePrefix(changeId) ? changeId : `${stamp}-${changeId}`;
  let targetDir = path.join(abandonedRoot, baseAbandonName);
  let suffix = 2;
  while (fs.existsSync(targetDir)) {
    targetDir = path.join(abandonedRoot, `${baseAbandonName}-${suffix++}`);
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

/**
 * Finds the most recent archived directory matching a given changeId (e.g. `2026-12-17-<changeId>`).
 */
export function findArchivedChangeDir(
  projectRoot: string,
  changeId: string
): string | null {
  const archived = listArchivedChangeIds(projectRoot);
  const escaped = changeId.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const dupSuffix = '(?:-(?:[2-9]|[1-9]\\d+))?';
  const pattern = hasValidIsoDatePrefix(changeId)
    ? new RegExp(`^(?:\\d{4}-\\d{2}-\\d{2}-)?${escaped}${dupSuffix}$`)
    : new RegExp(`^\\d{4}-\\d{2}-\\d{2}-${escaped}${dupSuffix}$`);
  const match = archived.find((name) => pattern.test(name));
  return match ? path.join(getArchiveDir(projectRoot), match) : null;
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

export function evaluateReviewStatus(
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

  const needsFingerprint = evidenceExists || Boolean(meta.review);
  const currentFingerprint = needsFingerprint
    ? computeWorkspaceFingerprint(projectRoot, {
        extraInputs: config.verification.inputs
      })
    : '';
  const currentArtifactsFingerprint = needsFingerprint
    ? computeArtifactsFingerprint(projectRoot, changeId)
    : '';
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
  const reviewEval = meta.review
    ? evaluateReviewStatus(meta, currentFingerprint, currentArtifactsFingerprint)
    : { passed: false, stale: false, degraded: false };

  const hasPlaceholderSpec =
    meta.mode === 'full' &&
    deltaSpecs.some((cap) => {
      try {
        const raw = fs.readFileSync(path.join(changeDir, 'specs', cap, 'spec.md'), 'utf8');
        return /(?:Example Capability Behavior|示例能力需求|<!--\s*本能力不可破坏的核心不变量|<!--\s*Non-negotiable invariant preserved across future changes)/i.test(maskMarkdownFencedCodeBlocks(raw));
      } catch { return false; }
    });
  const hasRedReceipt = fs.existsSync(path.join(changeDir, '.red-receipt.json')) || Boolean(meta.redEvidence);
  const derived = inferPhaseAndNextStep({
    changeId, mode: meta.mode, proposal, design, deltaSpecsCount: deltaSpecs.length,
    hasPlaceholderSpec, hasRedReceipt, requireTdd: config.workflow.requireTdd !== false,
    tasksTotal: tasks.total, tasksCompleted: tasks.completed, evidenceStatus,
    requireTwoStageReview: config.workflow.requireTwoStageReview, reviewPassed: reviewEval.passed
  });

  return {
    id: changeId, title: meta.title, mode: meta.mode, phase: derived.phase,
    createdAt: meta.createdAt, updatedAt: meta.updatedAt,
    artifacts: { proposal, design, tasks: tasksExists, evidence: evidenceExists, deltaSpecs },
    tasks, evidenceStatus, hasVerificationEvidence, reviewPassed: reviewEval.passed,
    ...(reviewEval.degraded ? { reviewDegraded: true } : {}),
    recommendedNext: derived.next
  };
}

function inferPhaseAndNextStep(input: {
  changeId: string; mode: WorkflowMode; proposal: boolean; design: boolean;
  deltaSpecsCount: number; hasPlaceholderSpec: boolean; hasRedReceipt: boolean;
  requireTdd: boolean; tasksTotal: number; tasksCompleted: number;
  evidenceStatus: EvidenceStatus; requireTwoStageReview: boolean; reviewPassed: boolean;
}): { phase: ChangePhase; next: string } {
  if (
    input.mode === 'full' &&
    (!input.proposal ||
      input.deltaSpecsCount === 0 ||
      (input.tasksTotal === 0 && input.hasPlaceholderSpec && input.evidenceStatus === 'missing' && !input.hasRedReceipt))
  ) {
    return { phase: 'propose', next: `Author proposal.md (<=15 lines) and delta specs (/sr:propose ${input.changeId})` };
  }
  if (input.tasksTotal > 0 && input.tasksCompleted < input.tasksTotal) {
    return { phase: 'execute', next: `Execute remaining ${input.tasksTotal - input.tasksCompleted} task(s) with TDD (/sr:execute ${input.changeId})` };
  }
  if (input.mode === 'full' && input.tasksTotal === 0 && input.requireTdd && !input.hasRedReceipt && input.evidenceStatus === 'missing') {
    return { phase: 'execute', next: `Write failing [S1]/[S2] tests, run \`specrule verify ${input.changeId} --red --test "<cmd>"\`, implement, then \`specrule finish ${input.changeId}\`` };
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

export function formatTitleFromId(id: string): string {
  return id
    .split('-')
    .filter(Boolean)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(' ');
}
