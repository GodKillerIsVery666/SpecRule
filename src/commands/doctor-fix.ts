import fs from 'node:fs';
import path from 'node:path';
import type { SpecRuleConfig } from '../types.js';
import {
  installToolAdapters,
  isGitTrackedFile,
  resolveGitInfoExcludePath
} from '../adapters/installer.js';
import { getToolById, resolveToolSelection } from '../adapters/registry.js';
import { configExists, loadConfigSafe } from '../core/config.js';
import { getConfigPath, getSpecRuleRoot } from '../core/paths.js';
import type { DoctorCheck } from './doctor.js';
import {
  hasUnsafeSymlinkPath,
  inspectSpecIndexHealth,
  repairSpecIndexSafely,
  type SpecIndexHealth
} from './doctor-spec-index.js';

export {
  hasUnsafeSymlinkPath,
  inspectSpecIndexHealth,
  repairSpecIndexSafely,
  type SpecIndexHealth
};

export type DoctorFixActionId = 'adapters-and-hooks' | 'spec-index';

export interface DoctorFixAction {
  id: DoctorFixActionId;
  before: string;
  after: string;
  files: string[];
}

export interface DoctorSkippedItem {
  name: string;
  status: 'warn' | 'fail';
  reason: string;
}

export interface DoctorFixResult {
  healthy: boolean;
  fixed: boolean;
  applied: DoctorFixAction[];
  skippedManual: DoctorSkippedItem[];
  warnings: string[];
  errors: string[];
  beforeChecks: DoctorCheck[];
  checks: DoctorCheck[];
}

function canRepairLocalExclude(projectRoot: string): boolean {
  try {
    return resolveGitInfoExcludePath(projectRoot) !== null;
  } catch {
    return false;
  }
}

function needsAdapterRepair(
  beforeChecks: DoctorCheck[],
  config: SpecRuleConfig,
  projectRoot: string
): boolean {
  const validAdapterNames = new Set(
    config.tools
      .map((id) => getToolById(id)?.name)
      .filter((name): name is string => Boolean(name))
      .map((name) => `Adapter: ${name}`)
  );
  const localExcludeFixable = canRepairLocalExclude(projectRoot);
  return beforeChecks.some(
    (c) =>
      c.status !== 'ok' &&
      (c.name === 'Universal skills (.agents/skills)' ||
        (c.name === 'Local stealth mode (.git/info/exclude)' &&
          c.status === 'warn' &&
          localExcludeFixable) ||
        validAdapterNames.has(c.name))
  );
}

export function runDoctorAutoFix(
  projectRoot: string,
  runChecks: (root: string) => DoctorCheck[]
): DoctorFixResult {
  const beforeChecks = runChecks(projectRoot);
  const applied: DoctorFixAction[] = [];
  const warnings: string[] = [];
  const errors: string[] = [];

  const buildSkipped = (checks: DoctorCheck[]): DoctorSkippedItem[] =>
    checks
      .filter((c) => c.status !== 'ok')
      .map((c) => ({ name: c.name, status: c.status as 'warn' | 'fail', reason: c.detail }));

  // Fail closed with ZERO writes if specrule/ or specrule/config.yaml traverses a symlink
  const cfgPath = getConfigPath(projectRoot);
  if (
    hasUnsafeSymlinkPath(projectRoot, getSpecRuleRoot(projectRoot)) ||
    hasUnsafeSymlinkPath(projectRoot, cfgPath)
  ) {
    return {
      healthy: false,
      fixed: false,
      applied,
      skippedManual: buildSkipped(beforeChecks),
      warnings,
      errors: [
        'DOCTOR_FIX_SYMLINK_ESCAPE: Refusing to run `doctor --fix` when specrule/ or specrule/config.yaml traverses a symbolic link.'
      ],
      beforeChecks,
      checks: beforeChecks
    };
  }

  // Fail closed with ZERO writes if workspace is uninitialized or config.yaml is invalid
  if (!configExists(projectRoot)) {
    return {
      healthy: false,
      fixed: false,
      applied,
      skippedManual: buildSkipped(beforeChecks),
      warnings,
      errors: ['Workspace is not initialized (missing specrule/config.yaml). Run `specrule init` first.'],
      beforeChecks,
      checks: beforeChecks
    };
  }

  const { config, parseError, configErrors } = loadConfigSafe(projectRoot);
  if (parseError) {
    return {
      healthy: false,
      fixed: false,
      applied,
      skippedManual: buildSkipped(beforeChecks),
      warnings,
      errors: [`Invalid YAML in specrule/config.yaml: ${parseError}. Fix config.yaml manually before running --fix.`],
      beforeChecks,
      checks: beforeChecks
    };
  }
  if (configErrors.length > 0) {
    return {
      healthy: false,
      fixed: false,
      applied,
      skippedManual: buildSkipped(beforeChecks),
      warnings,
      errors: configErrors.map(
        (e) => `CONFIG_VALIDATION_ERROR in specrule/config.yaml: ${e}. Fix config.yaml manually before running --fix.`
      ),
      beforeChecks,
      checks: beforeChecks
    };
  }

  // Enforce tool-adapters `--local` stealth invariant: fail closed if config.yaml is Git-tracked under localOnly
  if (config.workflow.localOnly && isGitTrackedFile(projectRoot, 'specrule/config.yaml')) {
    return {
      healthy: false,
      fixed: false,
      applied,
      skippedManual: buildSkipped(beforeChecks),
      warnings,
      errors: [
        'LOCAL_MODE_CONFLICT: Cannot run `doctor --fix` in --local mode while specrule/config.yaml is Git-tracked. Untrack specrule/config.yaml or disable workflow.localOnly.'
      ],
      beforeChecks,
      checks: beforeChecks
    };
  }

  // Allowlisted Repair #1: Managed adapters, skills, Claude hooks/settings & --local exclude block
  if (needsAdapterRepair(beforeChecks, config, projectRoot)) {
    const { tools } = resolveToolSelection(config.tools);
    if (tools.length === 0) {
      warnings.push('Skipped adapter repair because specrule/config.yaml contains no recognized tool IDs.');
    } else {
      const beforeSummary = beforeChecks
        .filter(
          (c) =>
            c.status !== 'ok' &&
            (c.name === 'Universal skills (.agents/skills)' ||
              c.name === 'Local stealth mode (.git/info/exclude)' ||
              c.name.startsWith('Adapter: '))
        )
        .map((c) => `${c.name}: ${c.detail}`)
        .join(' | ');
      // Preflight ALL managed adapter/skills/rules/hooks/settings targets so symlink/junction escape
      // fails closed with ZERO partial writes (while never blocking unrelated `.agents` when unused).
      const candidateManagedPaths = new Set<string>();
      const addWithParents = (relPath: string | null | undefined) => {
        if (!relPath) return;
        const clean = relPath.replace(/\\/g, '/').replace(/^\.\//, '').replace(/\/+$/, '');
        if (!clean) return;
        const segs = clean.split('/').filter(Boolean);
        let acc = '';
        for (const s of segs) {
          acc = acc ? `${acc}/${s}` : s;
          candidateManagedPaths.add(acc);
        }
      };
      const needsUniversalSkills = tools.some((t) => t.skillsDir === null);
      if (needsUniversalSkills || fs.existsSync(path.join(projectRoot, '.agents', 'skills'))) {
        addWithParents('.agents/skills');
      }
      if (config.workflow.gitignoreAdapters) addWithParents('.gitignore');
      if (config.workflow.localOnly) addWithParents('.git');
      for (const tool of tools) {
        addWithParents(tool.skillsDir);
        addWithParents(tool.commandsDir);
        addWithParents(tool.instructionFile?.path);
        addWithParents(tool.ruleFile?.path);
        if (tool.pluginStyle === 'claude') {
          addWithParents('.claude/hooks');
          addWithParents('.claude/hooks/specrule-session-start.mjs');
          if (config.workflow.guardMode !== 'off') {
            addWithParents('.claude/hooks/specrule-pre-tool-guard.mjs');
          }
          addWithParents('.claude/settings.json');
          addWithParents('.claude/settings.local.json');
          if (config.workflow.localOnly) addWithParents('CLAUDE.local.md');
        }
        if (tool.pluginStyle === 'antigravity') {
          addWithParents('.agents/plugins/specrule/hooks');
          addWithParents('.agents/plugins/specrule/hooks/session-start.mjs');
          if (config.workflow.guardMode !== 'off') {
            addWithParents('.agents/plugins/specrule/hooks/pre-tool-guard.mjs');
          }
          addWithParents('.agents/plugins/specrule/rules');
          addWithParents('.agents/plugins/specrule/rules/AGENTS.md');
          addWithParents('.agents/plugins/specrule/plugin.json');
          addWithParents('.agents/plugins/specrule/hooks.json');
        }
      }
      const symlinkedManaged = Array.from(candidateManagedPaths).find((rel) =>
        hasUnsafeSymlinkPath(projectRoot, path.join(projectRoot, ...rel.split('/')))
      );
      if (symlinkedManaged) {
        errors.push(
          `DOCTOR_FIX_SYMLINK_ESCAPE: Refusing adapter repair because "${symlinkedManaged}" traverses a symbolic link or junction.`
        );
      } else {
        try {
          const res = installToolAdapters({
            projectRoot,
            config,
            tools,
            useSymlink: false,
            gitignoreAdapters: Boolean(config.workflow.gitignoreAdapters),
            localOnly: Boolean(config.workflow.localOnly)
          });
          warnings.push(...res.warnings);
          const touched = Array.from(
            new Set([
              ...res.syncedSkillDirs,
              ...res.writtenFiles,
              ...res.updatedInstructionFiles,
              ...res.prunedPaths
            ])
          ).sort();
          applied.push({
            id: 'adapters-and-hooks',
            before: beforeSummary || 'Adapter/hook drift detected',
            after: `Synced ${tools.length} tool adapter(s) (${res.syncedSkillDirs.length} skill dir(s), ${res.writtenFiles.length} file(s), ${res.updatedInstructionFiles.length} instruction file(s))`,
            files: touched
          });
        } catch (err) {
          errors.push(err instanceof Error ? err.message : String(err));
        }
      }
    }
  }

  // Allowlisted Repair #2: Rebuild drifted/missing/corrupt specrule/spec-index.json (preserving contractTests baselines)
  const indexHealth = inspectSpecIndexHealth(projectRoot, config);
  if (indexHealth.unsafeSymlink) {
    errors.push(`DOCTOR_FIX_SYMLINK_ESCAPE: ${indexHealth.detail}`);
  } else if (indexHealth.drifted) {
    try {
      const repaired = repairSpecIndexSafely(projectRoot, config);
      applied.push({
        id: 'spec-index',
        before: indexHealth.detail,
        after: `Rebuilt ${repaired.writtenPath} (${repaired.capabilitiesCount} living spec(s), existing contractTests baselines preserved)`,
        files: [repaired.writtenPath]
      });
    } catch (err) {
      errors.push(err instanceof Error ? err.message : String(err));
    }
  }

  // Mandatory post-fix re-verification
  const afterChecks = runChecks(projectRoot);
  const skippedManual = buildSkipped(afterChecks);
  const healthy = !afterChecks.some((c) => c.status === 'fail') && errors.length === 0;
  return {
    healthy,
    fixed: applied.length > 0,
    applied,
    skippedManual,
    warnings,
    errors,
    beforeChecks,
    checks: afterChecks
  };
}
