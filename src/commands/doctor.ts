import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { SkillDocument } from '../types.js';
import { isGitTrackedFile, resolveGitInfoExcludePath } from '../adapters/installer.js';
import { getToolById } from '../adapters/registry.js';
import { ansi } from '../core/ansi.js';
import { configExists, loadConfigSafe } from '../core/config.js';
import { hasManagedBlock, LOCAL_EXCLUDE_BLOCK_START } from '../core/managed-block.js';
import { UNIVERSAL_SKILLS_DIR, resolveCommandProjectRoot } from '../core/paths.js';
import { loadCachedStoreSpecs } from '../core/stores.js';
import {
  auditCompetingPlanDirs,
  findCrossChangeConflicts,
  validateAll
} from '../core/validator.js';
import { resolveLanguage, t } from '../i18n/index.js';
import { loadBundledSkills } from '../skills/loader.js';

export interface DoctorCheck {
  name: string;
  status: 'ok' | 'warn' | 'fail';
  detail: string;
}

export interface DoctorCommandOptions {
  json?: boolean;
  lang?: string;
  cwd?: string;
}

interface SkillDirHealth {
  missing: string[];
  drifted: string[];
  orphaned: string[];
}

function sha256Normalized(content: string): string {
  return crypto
    .createHash('sha256')
    .update(content.replace(/\r\n/g, '\n'))
    .digest('hex');
}

function inspectSkillDirHealth(
  absBaseDir: string,
  bundledSkills: SkillDocument[]
): SkillDirHealth {
  const missing: string[] = [];
  const drifted: string[] = [];
  const orphaned: string[] = [];
  const bundledIds = new Set(bundledSkills.map((s) => s.id));

  for (const skill of bundledSkills) {
    const skillDir = path.join(absBaseDir, skill.id);
    const skillMdPath = path.join(skillDir, 'SKILL.md');
    if (!fs.existsSync(skillMdPath)) {
      missing.push(skill.id);
      continue;
    }

    let isDrifted = false;
    try {
      const installedMd = fs.readFileSync(skillMdPath, 'utf8');
      if (sha256Normalized(installedMd) !== sha256Normalized(skill.content)) {
        isDrifted = true;
      } else {
        for (const ref of skill.references) {
          const refPath = path.join(skillDir, ...ref.relPath.split('/'));
          if (!fs.existsSync(refPath)) {
            isDrifted = true;
            break;
          }
          const installedRef = fs.readFileSync(refPath, 'utf8');
          if (sha256Normalized(installedRef) !== sha256Normalized(ref.content)) {
            isDrifted = true;
            break;
          }
        }
      }
    } catch {
      isDrifted = true;
    }

    if (isDrifted) {
      drifted.push(skill.id);
    }
  }

  if (fs.existsSync(absBaseDir)) {
    try {
      for (const entry of fs.readdirSync(absBaseDir, { withFileTypes: true })) {
        if (
          (entry.isDirectory() || entry.isSymbolicLink()) &&
          entry.name.startsWith('specrule-') &&
          !bundledIds.has(entry.name)
        ) {
          orphaned.push(entry.name);
        }
      }
    } catch {
      // Ignore unreadable directory
    }
  }

  return { missing, drifted, orphaned: orphaned.sort() };
}

function formatSkillHealthProblems(health: SkillDirHealth): string[] {
  const parts: string[] = [];
  if (health.missing.length > 0) {
    parts.push(`missing ${health.missing.length}: ${health.missing.join(', ')}`);
  }
  if (health.drifted.length > 0) {
    parts.push(`drifted ${health.drifted.length}: ${health.drifted.join(', ')}`);
  }
  if (health.orphaned.length > 0) {
    parts.push(`orphaned ${health.orphaned.length}: ${health.orphaned.join(', ')}`);
  }
  return parts;
}

export function runDoctorChecks(projectRoot: string): DoctorCheck[] {
  const checks: DoctorCheck[] = [];

  const major = Number(process.versions.node.split('.')[0] ?? 0);
  checks.push({
    name: 'Node.js runtime',
    status: major >= 20 ? 'ok' : 'fail',
    detail: `v${process.versions.node} (requires >=20.0.0)`
  });

  checks.push({
    name: 'Git repository',
    status: fs.existsSync(path.join(projectRoot, '.git')) ? 'ok' : 'warn',
    detail: fs.existsSync(path.join(projectRoot, '.git'))
      ? '.git detected (worktree & branch workflows supported)'
      : 'Not a git repository (git worktree features unavailable)'
  });

  const hasCfg = configExists(projectRoot);
  if (!hasCfg) {
    checks.push({
      name: 'specrule/config.yaml',
      status: 'fail',
      detail: 'Missing — run `specrule init`'
    });
    return checks;
  }

  const { config, parseError } = loadConfigSafe(projectRoot);
  checks.push({
    name: 'specrule/config.yaml',
    status: parseError ? 'fail' : 'ok',
    detail: parseError
      ? `Invalid YAML syntax: ${parseError}`
      : 'Present and valid YAML'
  });
  if (parseError) return checks;
  const bundledSkills = loadBundledSkills();

  const canonicalSkillsDir = path.join(projectRoot, UNIVERSAL_SKILLS_DIR);
  const hasSpecRuleUniversalSkills = (() => {
    if (!fs.existsSync(canonicalSkillsDir)) return false;
    try {
      return fs
        .readdirSync(canonicalSkillsDir, { withFileTypes: true })
        .some(
          (entry) =>
            (entry.isDirectory() || entry.isSymbolicLink()) &&
            entry.name.startsWith('specrule-')
        );
    } catch {
      return false;
    }
  })();
  const needsUniversalSkills =
    config.tools.some((id) => getToolById(id)?.skillsDir === null) ||
    hasSpecRuleUniversalSkills;
  if (needsUniversalSkills) {
    const canonicalHealth = inspectSkillDirHealth(
      canonicalSkillsDir,
      bundledSkills
    );
    const canonicalProblems = formatSkillHealthProblems(canonicalHealth);
    checks.push({
      name: 'Universal skills (.agents/skills)',
      status: canonicalProblems.length === 0 ? 'ok' : 'warn',
      detail:
        canonicalProblems.length === 0
          ? `${bundledSkills.length}/${bundledSkills.length} SpecRule skills synced (SHA-256 verified)`
          : `${canonicalProblems.join('; ')} — run \`specrule update\``
    });
  }

  const localOnly = Boolean(config.workflow.localOnly);
  if (localOnly) {
    const excludePath = resolveGitInfoExcludePath(projectRoot);
    const hasLocalBlock =
      Boolean(excludePath) &&
      fs.existsSync(excludePath!) &&
      fs.readFileSync(excludePath!, 'utf8').includes(LOCAL_EXCLUDE_BLOCK_START);
    checks.push({
      name: 'Local stealth mode (.git/info/exclude)',
      status: hasLocalBlock ? 'ok' : 'warn',
      detail: hasLocalBlock
        ? 'Active (SpecRule paths excluded locally; .gitignore & tracked files untouched)'
        : 'Local exclude block missing — run `specrule update --local`'
    });
  }

  for (const toolId of config.tools) {
    const adapter = getToolById(toolId);
    if (!adapter) {
      checks.push({
        name: `Tool adapter: ${toolId}`,
        status: 'warn',
        detail: 'Unknown tool ID in config.yaml'
      });
      continue;
    }

    const missingParts: string[] = [];
    if (adapter.skillsDir) {
      const skillHealth = inspectSkillDirHealth(
        path.join(projectRoot, adapter.skillsDir),
        bundledSkills
      );
      const problems = formatSkillHealthProblems(skillHealth);
      if (problems.length > 0) {
        missingParts.push(`${adapter.skillsDir} (${problems.join('; ')})`);
      }
    }
    if (adapter.ruleFile) {
      const ruleTrackedSkipped = localOnly && isGitTrackedFile(projectRoot, adapter.ruleFile.path);
      if (!ruleTrackedSkipped && !fs.existsSync(path.join(projectRoot, adapter.ruleFile.path))) {
        missingParts.push(adapter.ruleFile.path);
      }
    }
    if (adapter.instructionFile) {
      const instrRel = adapter.instructionFile.path;
      if (localOnly && isGitTrackedFile(projectRoot, instrRel)) {
        if (instrRel === 'CLAUDE.md' && !isGitTrackedFile(projectRoot, 'CLAUDE.local.md')) {
          const localClaudePath = path.join(projectRoot, 'CLAUDE.local.md');
          if (
            !fs.existsSync(localClaudePath) ||
            !hasManagedBlock(fs.readFileSync(localClaudePath, 'utf8'))
          ) {
            missingParts.push('CLAUDE.local.md (managed block)');
          }
        }
        // Other Git-tracked instruction files are intentionally preserved untouched in --local mode
      } else {
        const instrPath = path.join(projectRoot, instrRel);
        if (
          !fs.existsSync(instrPath) ||
          !hasManagedBlock(fs.readFileSync(instrPath, 'utf8'))
        ) {
          missingParts.push(`${instrRel} (managed block)`);
        }
      }
    }

    checks.push({
      name: `Adapter: ${adapter.name}`,
      status: missingParts.length === 0 ? 'ok' : 'warn',
      detail:
        missingParts.length === 0
          ? 'Synced (SHA-256 verified)'
          : `Out of sync (${missingParts.join(', ')}) — run \`specrule update\``
    });
  }

  if (config.stores && config.stores.length > 0) {
    const storeState = loadCachedStoreSpecs(projectRoot, config);
    const total = config.stores.length;
    const problems = [
      ...(storeState.missingStores.length > 0
        ? [`missing cache: ${storeState.missingStores.join(', ')}`]
        : []),
      ...(storeState.invalidStores.length > 0
        ? [`invalid name: ${storeState.invalidStores.join(', ')}`]
        : [])
    ];
    checks.push({
      name: 'Shared spec stores (specrule/.stores)',
      status: problems.length === 0 ? 'ok' : 'warn',
      detail:
        problems.length === 0
          ? `${total}/${total} read-only store(s) cached (${storeState.specs.length} spec(s))`
          : `${problems.join('; ')} — run \`specrule update\``
    });
  }

  const conflicts = findCrossChangeConflicts(projectRoot);
  const validationResults = validateAll(projectRoot, {
    precomputedConflicts: conflicts
  });
  const failedTargets = validationResults.filter((r) => !r.valid);
  const warningCount = validationResults.reduce(
    (sum, r) => sum + r.issues.filter((i) => i.severity === 'warning').length,
    0
  );
  checks.push({
    name: 'Specs & active changes validation',
    status: failedTargets.length > 0 ? 'fail' : warningCount > 0 ? 'warn' : 'ok',
    detail:
      failedTargets.length > 0
        ? `${failedTargets.length} target(s) failed validation: ${failedTargets.map((r) => r.target).join(', ')}`
        : warningCount > 0
          ? `${validationResults.length} target(s) valid with ${warningCount} warning(s)`
          : `${validationResults.length} target(s) valid`
  });

  checks.push({
    name: 'Cross-change requirement conflicts',
    status: conflicts.length === 0 ? 'ok' : 'warn',
    detail:
      conflicts.length === 0
        ? 'No overlapping active requirements'
        : `${conflicts.length} conflict(s): ${conflicts.map((c) => `${c.capability}::${c.requirement} (${c.changeIds.join(' vs ')})`).join('; ')}`
  });

  const competing = auditCompetingPlanDirs(projectRoot);
  checks.push({
    name: 'Single Source of Truth (competing plan dirs)',
    status:
      competing.length === 0
        ? 'ok'
        : config.workflow.guardMode === 'block'
          ? 'fail'
          : 'warn',
    detail:
      competing.length === 0
        ? 'Clean (no competing docs/plans or openspec/changes files)'
        : `${competing.length} competing file(s): ${competing.slice(0, 3).join(', ')}`
  });

  return checks;
}

export function runDoctorCommand(options: DoctorCommandOptions): void {
  const projectRoot = resolveCommandProjectRoot(options.cwd);
  const { config } = loadConfigSafe(projectRoot);
  const lang = resolveLanguage(config.language, options.lang);
  const checks = runDoctorChecks(projectRoot);
  const hasFailures = checks.some((c) => c.status === 'fail');

  if (options.json) {
    console.log(JSON.stringify({ healthy: !hasFailures, checks }, null, 2));
    if (hasFailures) process.exitCode = 1;
    return;
  }

  console.log(`\n${ansi.bold(t(lang, 'doctorTitle'))}\n`);
  for (const check of checks) {
    const icon =
      check.status === 'ok'
        ? ansi.green('✔')
        : check.status === 'warn'
          ? ansi.yellow('!')
          : ansi.red('✖');
    console.log(`  ${icon} ${ansi.bold(check.name)}: ${check.detail}`);
  }

  if (hasFailures) {
    console.error(ansi.red(`\n✖ ${t(lang, 'doctorIssuesFound')}\n`));
    process.exitCode = 1;
  } else {
    console.log(ansi.green(`\n✔ ${t(lang, 'doctorHealthy')}\n`));
  }
}
