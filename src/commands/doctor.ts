import fs from 'node:fs';
import path from 'node:path';
import { getToolById } from '../adapters/registry.js';
import { ansi } from '../core/ansi.js';
import { configExists, loadConfigSafe } from '../core/config.js';
import { hasManagedBlock } from '../core/managed-block.js';
import { UNIVERSAL_SKILLS_DIR } from '../core/paths.js';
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

  const missingCanonical = bundledSkills.filter(
    (s) => !fs.existsSync(path.join(projectRoot, UNIVERSAL_SKILLS_DIR, s.id, 'SKILL.md'))
  );
  checks.push({
    name: 'Universal skills (.agents/skills)',
    status: missingCanonical.length === 0 ? 'ok' : 'warn',
    detail:
      missingCanonical.length === 0
        ? `${bundledSkills.length}/${bundledSkills.length} SpecRule skills synced`
        : `Missing ${missingCanonical.length} skill(s): ${missingCanonical.map((s) => s.id).join(', ')} — run \`specrule update\``
  });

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
      const checkSkill = path.join(projectRoot, adapter.skillsDir, 'specrule-using', 'SKILL.md');
      if (!fs.existsSync(checkSkill)) {
        missingParts.push(adapter.skillsDir);
      }
    }
    if (adapter.ruleFile && !fs.existsSync(path.join(projectRoot, adapter.ruleFile.path))) {
      missingParts.push(adapter.ruleFile.path);
    }
    if (adapter.instructionFile) {
      const instrPath = path.join(projectRoot, adapter.instructionFile.path);
      if (
        !fs.existsSync(instrPath) ||
        !hasManagedBlock(fs.readFileSync(instrPath, 'utf8'))
      ) {
        missingParts.push(`${adapter.instructionFile.path} (managed block)`);
      }
    }

    checks.push({
      name: `Adapter: ${adapter.name}`,
      status: missingParts.length === 0 ? 'ok' : 'warn',
      detail:
        missingParts.length === 0
          ? 'Synced'
          : `Out of sync (${missingParts.join(', ')}) — run \`specrule update\``
    });
  }

  const validationResults = validateAll(projectRoot);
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

  const conflicts = findCrossChangeConflicts(projectRoot);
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
  const projectRoot = options.cwd ?? process.cwd();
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
