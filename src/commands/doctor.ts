import fs from 'node:fs';
import path from 'node:path';
import { isGitTrackedFile, resolveGitInfoExcludePath } from '../adapters/installer.js';
import { getToolById } from '../adapters/registry.js';
import { ansi } from '../core/ansi.js';
import { listActiveChangeIds } from '../core/change-manager/change-ids.js';
import { configExists, loadConfigSafe } from '../core/config.js';
import { getGitGuardStatus } from '../core/git-guard.js';
import {
  hasManagedBlock,
  LOCAL_EXCLUDE_BLOCK_END,
  LOCAL_EXCLUDE_BLOCK_START
} from '../core/managed-block.js';
import {
  getConfigPath,
  getSpecRuleRoot,
  resolveCommandProjectRoot,
  UNIVERSAL_SKILLS_DIR
} from '../core/paths.js';
import { detectMultiModuleManualProbeAdvice } from '../core/probe-runner/multimodule-advisor.js';
import { loadCachedStoreSpecs } from '../core/stores.js';
import { inspectConfiguredVerificationBinaries } from '../core/toolchain-probe.js';
import {
  auditCompetingPlanDirs,
  DEFAULT_STALE_CHANGE_DAYS,
  findCrossChangeConflicts,
  getChangeStaleDays,
  validateAll
} from '../core/validator.js';
import { resolveLanguage, t } from '../i18n/index.js';
import { loadBundledSkills } from '../skills/loader.js';
import {
  hasUnsafeSymlinkPath,
  inspectSpecIndexHealth,
  runDoctorAutoFix
} from './doctor-fix.js';
import {
  formatSkillHealthProblems,
  inspectAntigravityPluginAndHooks,
  inspectClaudeHooksAndSettings,
  inspectSkillDirHealth
} from './doctor-health.js';
import { inspectLivingSpecsHygiene } from './doctor-spec-index.js';
import {
  inspectMultiModuleProbeConfigState,
  runDoctorProbeSetupCommand
} from './doctor-probe-setup.js';

export interface DoctorCheck {
  name: string;
  status: 'ok' | 'warn' | 'fail';
  detail: string;
}

export interface DoctorCommandOptions {
  fix?: boolean;
  setupProbe?: boolean;
  module?: string;
  json?: boolean;
  lang?: string;
  cwd?: string;
}

function hasPairedLocalExcludeBlock(content: string): boolean {
  const startIdx = content.indexOf(LOCAL_EXCLUDE_BLOCK_START);
  if (startIdx === -1) return false;
  const endIdx = content.indexOf(LOCAL_EXCLUDE_BLOCK_END, startIdx + LOCAL_EXCLUDE_BLOCK_START.length);
  return endIdx > startIdx;
}

export function runDoctorChecks(projectRoot: string): DoctorCheck[] {
  const checks: DoctorCheck[] = [];

  const major = Number(process.versions.node.split('.')[0] ?? 0);
  checks.push({
    name: 'Node.js runtime',
    status: major >= 20 ? 'ok' : 'fail',
    detail: `v${process.versions.node} (requires >=20.0.0)`
  });

  const isGitRepo = fs.existsSync(path.join(projectRoot, '.git'));
  checks.push({
    name: 'Git repository',
    status: isGitRepo ? 'ok' : 'warn',
    detail: isGitRepo
      ? '.git detected (worktree & branch workflows supported)'
      : 'Not a git repository (git worktree features unavailable)'
  });
  const guardStatus = getGitGuardStatus(projectRoot);
  if (guardStatus.status === 'inactive-missing-dispatcher') {
    checks.push({ name: 'L1 Git Guard (Husky)', status: 'warn', detail: guardStatus.message });
  }

  const cfgPath = getConfigPath(projectRoot);
  if (
    hasUnsafeSymlinkPath(projectRoot, getSpecRuleRoot(projectRoot)) ||
    hasUnsafeSymlinkPath(projectRoot, cfgPath)
  ) {
    checks.push({
      name: 'specrule/config.yaml',
      status: 'fail',
      detail: 'Refusing symlinked specrule/ or specrule/config.yaml (remove symlink manually)'
    });
    return checks;
  }

  const hasCfg = configExists(projectRoot);
  if (!hasCfg) {
    checks.push({
      name: 'specrule/config.yaml',
      status: 'fail',
      detail: 'Missing — run `specrule init`'
    });
    return checks;
  }

  const { config, parseError, configErrors, configWarnings } = loadConfigSafe(projectRoot);
  const configHasHardError = Boolean(parseError || configErrors.length > 0);
  checks.push({
    name: 'specrule/config.yaml',
    status: configHasHardError ? 'fail' : configWarnings.length > 0 ? 'warn' : 'ok',
    detail: parseError
      ? `Invalid YAML syntax: ${parseError}`
      : configErrors.length > 0
        ? `INVALID_CONFIG: ${configErrors.join('; ')}`
        : configWarnings.length > 0
          ? `Valid with warning(s): ${configWarnings.join('; ')}`
          : 'Present and valid YAML'
  });
  if (configHasHardError) return checks;
  const bundledSkills = loadBundledSkills();
  const localOnly = Boolean(config.workflow.localOnly);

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
      projectRoot,
      canonicalSkillsDir,
      bundledSkills,
      localOnly
    );
    const canonicalProblems = formatSkillHealthProblems(canonicalHealth);
    checks.push({
      name: 'Universal skills (.agents/skills)',
      status: canonicalProblems.length === 0 ? 'ok' : 'warn',
      detail:
        canonicalProblems.length === 0
          ? `${bundledSkills.length}/${bundledSkills.length} SpecRule skills synced (SHA-256 verified)`
          : `${canonicalProblems.join('; ')} — run \`specrule doctor --fix\``
    });
  }

  if (localOnly) {
    try {
      const excludePath = resolveGitInfoExcludePath(projectRoot);
      if (!excludePath) {
        checks.push({
          name: 'Local stealth mode (.git/info/exclude)',
          status: 'warn',
          detail: 'Not a git repository — .git/info/exclude unavailable (manual git init required)'
        });
      } else {
        const hasLocalBlock =
          fs.existsSync(excludePath) &&
          hasPairedLocalExcludeBlock(fs.readFileSync(excludePath, 'utf8'));
        checks.push({
          name: 'Local stealth mode (.git/info/exclude)',
          status: hasLocalBlock ? 'ok' : 'warn',
          detail: hasLocalBlock
            ? 'Active (SpecRule paths excluded locally; .gitignore & tracked files untouched)'
            : 'Local exclude block missing — run `specrule doctor --fix`'
        });
      }
    } catch (err) {
      checks.push({
        name: 'Local stealth mode (.git/info/exclude)',
        status: 'fail',
        detail: err instanceof Error ? err.message : String(err)
      });
    }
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
        projectRoot,
        path.join(projectRoot, adapter.skillsDir),
        bundledSkills,
        localOnly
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

    if (adapter.id === 'claude') {
      missingParts.push(
        ...inspectClaudeHooksAndSettings(projectRoot, config.workflow.guardMode, localOnly)
      );
    } else if (adapter.id === 'antigravity') {
      missingParts.push(
        ...inspectAntigravityPluginAndHooks(projectRoot, config, localOnly)
      );
    }

    checks.push({
      name: `Adapter: ${adapter.name}`,
      status: missingParts.length === 0 ? 'ok' : 'warn',
      detail:
        missingParts.length === 0
          ? 'Synced (SHA-256 verified)'
          : `Out of sync (${missingParts.join(', ')}) — run \`specrule doctor --fix\``
    });
  }

  const indexHealth = inspectSpecIndexHealth(projectRoot, config);
  checks.push({
    name: 'Spec Index (specrule/spec-index.json)',
    status: indexHealth.status,
    detail: indexHealth.detail
  });

  const hygieneHealth = inspectLivingSpecsHygiene(projectRoot);
  checks.push({
    name: 'Living spec hygiene (anti-bloat)',
    status: hygieneHealth.status,
    detail: hygieneHealth.detail
  });

  const binReport = inspectConfiguredVerificationBinaries(projectRoot, config.verification);
  if (!binReport.ok) {
    const details = binReport.missing
      .map((m) => `${m.label}="${m.binary}"${m.hint ? ` (${m.hint})` : ''}`)
      .join(', ');
    checks.push({
      name: 'Verification binaries (PATH)',
      status: 'warn',
      detail: `Missing executable(s) for configured verification commands: ${details}`
    });
  }

  const multiModAdvice = detectMultiModuleManualProbeAdvice(projectRoot);
  if (multiModAdvice.detected) {
    const probeCfgState = inspectMultiModuleProbeConfigState(config.verification);
    checks.push({
      name: 'Multi-module probe config (manual-cmd)',
      status: probeCfgState.state === 'complete' ? 'ok' : 'warn',
      detail:
        probeCfgState.state === 'complete'
          ? `Configured (${multiModAdvice.kind} via ${multiModAdvice.sourceFile}; verification.probeTargetDir & verification.probeCommand are set)`
          : probeCfgState.state === 'partial'
            ? `Incomplete multi-module probe config (missing verification.${probeCfgState.missingField}; ${multiModAdvice.kind} via ${multiModAdvice.sourceFile}). Run \`specrule doctor --setup-probe\` to complete configuration.\n${multiModAdvice.yamlSnippet}`
            : `${multiModAdvice.summary}\n${multiModAdvice.yamlSnippet}\nRun \`specrule doctor --setup-probe\` to configure interactively.`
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

  const strayRootProbesDir = path.join(projectRoot, '.probes');
  if (fs.existsSync(strayRootProbesDir)) {
    checks.push({
      name: 'Stray probe directory (.probes)',
      status: 'warn',
      detail:
        'Found `.probes/` at repository root — adversarial probes must live under `specrule/changes/<id>/.probes/`. Move or delete the stray root `.probes/` directory.'
    });
  }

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

  const staleThreshold =
    typeof config.workflow.staleDays === 'number' && config.workflow.staleDays >= 1
      ? Math.floor(config.workflow.staleDays)
      : DEFAULT_STALE_CHANGE_DAYS;
  const staleChanges = listActiveChangeIds(projectRoot)
    .map((id) => ({ id, days: getChangeStaleDays(projectRoot, id) }))
    .filter((entry) => entry.days >= staleThreshold);
  if (staleChanges.length > 0) {
    checks.push({
      name: 'Stale active changes',
      status: 'warn',
      detail: `${staleChanges.length} stale change(s) (>=${staleThreshold}d): ${staleChanges.map((s) => `${s.id} (${s.days}d)`).join(', ')} — consider \`specrule abandon <id> --reason "..."\``
    });
  }

  return checks;
}

export async function runDoctorCommand(options: DoctorCommandOptions): Promise<void> {
  const projectRoot = resolveCommandProjectRoot(options.cwd);
  const { config } = loadConfigSafe(projectRoot);
  const lang = resolveLanguage(config.language, options.lang);

  if (options.setupProbe || options.module !== undefined) {
    await runDoctorProbeSetupCommand(projectRoot, { ...options, lang });
    return;
  }

  if (options.fix) {
    const fixResult = runDoctorAutoFix(projectRoot, runDoctorChecks);
    if (options.json) {
      console.log(JSON.stringify(fixResult, null, 2));
      if (!fixResult.healthy || fixResult.errors.length > 0) process.exitCode = 1;
      return;
    }

    console.log(`\n${ansi.bold(t(lang, 'doctorTitle'))} (--fix)\n`);
    if (fixResult.applied.length === 0) {
      console.log(
        ansi.dim(
          lang === 'zh-CN'
            ? '  (白名单自愈无待修项，未写入任何文件)'
            : '  (No whitelisted drift to repair — zero files modified)'
        )
      );
    } else {
      for (const act of fixResult.applied) {
        console.log(`  ${ansi.green('✔')} ${ansi.bold(`[FIX:${act.id}]`)}`);
        console.log(`      before: ${ansi.yellow(act.before)}`);
        console.log(`      after : ${ansi.green(act.after)}`);
      }
    }
    for (const w of fixResult.warnings) {
      console.warn(ansi.yellow(`  ! ${w}`));
    }
    for (const e of fixResult.errors) {
      console.error(ansi.red(`  ✖ ${e}`));
    }
    console.log('');
    for (const check of fixResult.checks) {
      const icon =
        check.status === 'ok'
          ? ansi.green('✔')
          : check.status === 'warn'
            ? ansi.yellow('!')
            : ansi.red('✖');
      console.log(`  ${icon} ${ansi.bold(check.name)}: ${check.detail}`);
    }
    if (!fixResult.healthy || fixResult.errors.length > 0) {
      console.error(ansi.red(`\n✖ ${t(lang, 'doctorIssuesFound')}\n`));
      process.exitCode = 1;
    } else {
      console.log(ansi.green(`\n✔ ${t(lang, 'doctorHealthy')}\n`));
    }
    return;
  }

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
