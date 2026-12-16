import fs from 'node:fs';
import path from 'node:path';
import YAML from 'yaml';
import type {
  ChangeMetadata,
  ChangePhase,
  ChangeSummary,
  MergeDeltaStats,
  ResolvedLanguage,
  WorkflowMode
} from '../types.js';
import { mergeDeltaSpec } from './delta-merger.js';
import {
  CHANGE_META_FILE,
  getArchiveDir,
  getChangeDir,
  getChangesDir,
  getLivingSpecsDir,
  isValidChangeId,
  slugifyChangeId
} from './paths.js';
import { hasRealEvidence, parseLivingSpec, parseTasks } from './spec-parser.js';
import {
  renderDeltaSpecTemplate,
  renderDesignTemplate,
  renderEvidenceTemplate,
  renderProposalTemplate,
  renderTasksTemplate
} from './templates.js';
import {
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
    throw new Error(
      `Invalid change ID "${options.id}". Use lowercase letters, digits, and hyphens.`
    );
  }

  const changeDir = getChangeDir(projectRoot, changeId);
  if (fs.existsSync(changeDir)) {
    throw new Error(`Change "${changeId}" already exists.`);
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

export function getChangeSummary(projectRoot: string, changeId: string): ChangeSummary {
  const changeDir = getChangeDir(projectRoot, changeId);
  if (!fs.existsSync(changeDir)) {
    throw new Error(`Change "${changeId}" not found.`);
  }

  const meta = readChangeMetadata(changeDir, changeId);
  const proposal = fs.existsSync(path.join(changeDir, 'proposal.md'));
  const design = fs.existsSync(path.join(changeDir, 'design.md'));
  const tasksExists = fs.existsSync(path.join(changeDir, 'tasks.md'));
  const evidenceExists = fs.existsSync(path.join(changeDir, 'evidence.md'));
  const deltaSpecs = listDeltaSpecCapabilities(changeDir);

  const tasks = tasksExists
    ? parseTasks(fs.readFileSync(path.join(changeDir, 'tasks.md'), 'utf8'))
    : { total: 0, completed: 0, pending: 0, items: [] };

  const hasVerificationEvidence = evidenceExists
    ? hasRealEvidence(fs.readFileSync(path.join(changeDir, 'evidence.md'), 'utf8'))
    : false;

  const derived = inferPhaseAndNextStep({
    changeId,
    mode: meta.mode,
    proposal,
    design,
    deltaSpecsCount: deltaSpecs.length,
    tasksTotal: tasks.total,
    tasksCompleted: tasks.completed,
    hasVerificationEvidence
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
    hasVerificationEvidence,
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
  hasVerificationEvidence: boolean;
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
  if (!input.hasVerificationEvidence) {
    return {
      phase: 'verify',
      next: `Run deterministic verification (specrule verify ${input.changeId}) & two-stage review (/sr:review ${input.changeId})`
    };
  }
  return {
    phase: 'archive',
    next: `Preview diff (specrule diff ${input.changeId}) & archive (specrule archive ${input.changeId})`
  };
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
}

export function archiveChange(
  projectRoot: string,
  changeId: string,
  options: ArchiveChangeOptions = {}
): ArchiveChangeResult {
  const changeDir = getChangeDir(projectRoot, changeId);
  if (!fs.existsSync(changeDir)) {
    throw new Error(`Change "${changeId}" not found.`);
  }

  const validation = validateChange(projectRoot, changeId, { strict: false });
  if (!validation.valid && !options.force) {
    const errorLines = validation.issues
      .filter((i) => i.severity === 'error')
      .map((i) => `  - [${i.code}] ${i.message}`)
      .join('\n');
    throw new Error(`VALIDATION_BLOCKED\n${errorLines}`);
  }

  const summary = getChangeSummary(projectRoot, changeId);
  if (summary.tasks.pending > 0 && !options.force) {
    throw new Error(
      `TASKS_INCOMPLETE:${summary.tasks.completed}/${summary.tasks.total}`
    );
  }

  const mergedCapabilities: ArchiveChangeResult['mergedCapabilities'] = [];
  const plannedWrites: Array<{ targetPath: string; content: string }> = [];

  if (!options.skipSpecs) {
    const deltaCaps = listDeltaSpecCapabilities(changeDir);
    for (const cap of deltaCaps) {
      const deltaPath = path.join(changeDir, 'specs', cap, 'spec.md');
      const livingPath = path.join(getLivingSpecsDir(projectRoot), cap, 'spec.md');
      const baseMarkdown = fs.existsSync(livingPath)
        ? fs.readFileSync(livingPath, 'utf8')
        : null;
      const deltaMarkdown = fs.readFileSync(deltaPath, 'utf8');
      const mergeResult = mergeDeltaSpec(baseMarkdown, deltaMarkdown, cap);

      if (mergeResult.errors.length > 0 && !options.force) {
        throw new Error(
          `DELTA_MERGE_FAILED:${cap}\n${mergeResult.errors.map((e) => `  - ${e}`).join('\n')}`
        );
      }

      plannedWrites.push({
        targetPath: livingPath,
        content: mergeResult.mergedMarkdown
      });
      mergedCapabilities.push({
        capability: cap,
        stats: mergeResult.stats,
        warnings: mergeResult.warnings
      });
    }
  }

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
    for (const write of plannedWrites) {
      fs.mkdirSync(path.dirname(write.targetPath), { recursive: true });
      fs.writeFileSync(write.targetPath, write.content, 'utf8');
    }

    const meta = readChangeMetadata(changeDir, changeId);
    meta.phase = 'archive';
    meta.updatedAt = new Date().toISOString();
    fs.writeFileSync(
      path.join(changeDir, CHANGE_META_FILE),
      YAML.stringify(meta, { indent: 2 }),
      'utf8'
    );

    fs.mkdirSync(archiveRoot, { recursive: true });
    fs.renameSync(changeDir, targetArchiveDir);
  }

  return {
    changeId,
    archiveDir: targetArchiveDir,
    mergedCapabilities,
    dryRun: Boolean(options.dryRun),
    skippedSpecs: Boolean(options.skipSpecs)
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
