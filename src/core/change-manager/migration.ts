import fs from 'node:fs';
import path from 'node:path';
import YAML from 'yaml';
import type { ChangeMetadata, ResolvedLanguage, WorkflowMode } from '../../types.js';
import { writeFileAtomically } from '../atomic-fs.js';
import { loadConfig } from '../config.js';
import { SpecRuleError } from '../errors.js';
import {
  CHANGE_META_FILE,
  getArchiveDir,
  getChangeDir,
  getChangesDir,
  getLivingSpecsDir,
  toPosixPath
} from '../paths.js';
import { renderDeltaSpecTemplate, renderProposalTemplate, renderTasksTemplate } from '../templates.js';
import { listDeltaSpecCapabilities, readChangeMetadata } from '../validator.js';
import { buildMigratedDeltaFromQuickSpec, formatTitleFromId, resolveSafeCapabilitySpecDir } from './lifecycle.js';
import type { MigrateOpenSpecResult, UpgradeModeResult } from './types.js';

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
