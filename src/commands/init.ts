import fs from 'node:fs';
import readline from 'node:readline/promises';
import { stdin as input, stdout as output } from 'node:process';
import type { LanguageCode, ResolvedLanguage, WorkflowMode } from '../types.js';
import { installToolAdapters, isGitTrackedFile } from '../adapters/installer.js';
import {
  detectAutoInitTools,
  resolveToolSelection
} from '../adapters/registry.js';
import { ansi } from '../core/ansi.js';
import {
  configExists,
  createDefaultConfig,
  detectProjectVerificationCommands,
  loadConfigSafe,
  saveConfig
} from '../core/config.js';
import {
  getArchiveDir,
  getChangesDir,
  getLivingSpecsDir,
  getProjectDocPath,
  getSpecRuleRoot
} from '../core/paths.js';
import { assertSafeProjectPath } from '../core/safe-path.js';
import { renderProjectDocTemplate } from '../core/templates.js';
import { filterDetectedInitVerification } from '../core/toolchain-probe.js';
import { trustVerificationCommands } from '../core/trust.js';
import {
  normalizeLanguageCode,
  resolveLanguage,
  t
} from '../i18n/index.js';
import { canPromptInteractive } from '../core/interactive-tty.js';

export interface InitCommandOptions {
  tools?: string;
  lang?: string;
  mode?: string;
  symlink?: boolean;
  gitignoreAdapters?: boolean;
  local?: boolean;
  yes?: boolean;
  cwd?: string;
}

function expandInteractivePreset(answer: string): string[] {
  const trimmed = answer.trim();
  if (trimmed === '1') return ['flagship'];
  if (trimmed === '2') return ['flagship', 'china'];
  if (trimmed === '3') return ['all'];
  return trimmed.split(',').map((s) => s.trim());
}

export async function runInitCommand(options: InitCommandOptions): Promise<void> {
  const projectRoot = options.cwd ?? process.cwd();
  const existing = configExists(projectRoot);
  const loaded = existing ? loadConfigSafe(projectRoot) : { config: createDefaultConfig(), parseError: null };
  if (existing && loaded.parseError) {
    console.error(
      ansi.red(
        `✖ Invalid YAML syntax in specrule/config.yaml: ${loaded.parseError}. Fix it before running \`specrule init\`.`
      )
    );
    process.exitCode = 1;
    return;
  }
  const currentConfig = loaded.config;

  const initialLang: ResolvedLanguage = resolveLanguage(
    currentConfig.language,
    options.lang
  );

  console.log(
    `\n${ansi.bold(ansi.cyan('SpecRule'))} ${ansi.dim(`— ${t(initialLang, 'bannerSubtitle')}`)}\n`
  );

  if (existing) {
    console.log(ansi.yellow(t(initialLang, 'alreadyInitialized')));
  }

  let selectedLangCode: LanguageCode = options.lang
    ? normalizeLanguageCode(options.lang)
    : existing
      ? currentConfig.language
      : 'auto';

  let selectedMode: WorkflowMode =
    options.mode === 'quick' || options.mode === 'full'
      ? options.mode
      : currentConfig.defaultMode;

  const autoDetected = detectAutoInitTools(projectRoot);
  const defaultToolIds = autoDetected.tools;

  let rawToolTokens: string[];
  if (options.tools) {
    rawToolTokens = options.tools.split(',').map((s) => s.trim());
  } else if (!canPromptInteractive({ yes: options.yes })) {
    rawToolTokens = existing ? currentConfig.tools : defaultToolIds;
  } else {
    const rl = readline.createInterface({ input, output });
    try {
      const langAnswer = await rl.question(
        `${t(initialLang, 'promptSelectLang')} (${selectedLangCode}): `
      );
      if (langAnswer.trim()) {
        selectedLangCode = normalizeLanguageCode(langAnswer);
      }

      const activeLang = resolveLanguage(selectedLangCode);
      const modeAnswer = await rl.question(
        `${t(activeLang, 'promptSelectMode')} (${selectedMode}): `
      );
      if (modeAnswer.trim() === 'quick' || modeAnswer.trim() === 'full') {
        selectedMode = modeAnswer.trim() as WorkflowMode;
      }

      const defaultDisplay = (existing ? currentConfig.tools : defaultToolIds).join(',');
      const toolsAnswer = await rl.question(
        `${t(activeLang, 'promptSelectPreset')} [${defaultDisplay}]: `
      );
      rawToolTokens = toolsAnswer.trim()
        ? expandInteractivePreset(toolsAnswer)
        : existing
          ? currentConfig.tools
          : defaultToolIds;
    } finally {
      rl.close();
    }
  }

  const { tools, unknown } = resolveToolSelection(rawToolTokens);
  if (unknown.length > 0) {
    console.warn(
      ansi.yellow(`Warning: unknown tool ID(s) ignored: ${unknown.join(', ')}`)
    );
  }
  if (options.tools && tools.length === 0 && unknown.length > 0) {
    console.error(
      ansi.red(
        `✖ No valid AI tool matched "--tools ${options.tools}" (unknown: ${unknown.join(', ')}). Run \`specrule tools\` to list supported IDs.`
      )
    );
    process.exitCode = 1;
    return;
  }
  const finalTools =
    tools.length > 0 ? tools : resolveToolSelection(['universal']).tools;

  const effectiveLocalOnly = options.local ?? Boolean(currentConfig.workflow.localOnly);
  if (effectiveLocalOnly && isGitTrackedFile(projectRoot, 'specrule/config.yaml')) {
    console.error(
      ansi.red(
        '✖ Cannot enable --local mode because specrule/config.yaml is already Git-tracked. Use standard team mode (without --local) or untrack specrule/config.yaml first.'
      )
    );
    process.exitCode = 1;
    return;
  }

  const displayLang = resolveLanguage(selectedLangCode);
  const rawDetected = detectProjectVerificationCommands(projectRoot);
  const filteredInit = filterDetectedInitVerification(projectRoot, rawDetected);
  const detectedVerification = filteredInit.verification;
  const mergedVerification = {
    testCommand:
      currentConfig.verification.testCommand?.trim() ||
      detectedVerification.testCommand ||
      '',
    lintCommand:
      currentConfig.verification.lintCommand?.trim() ||
      detectedVerification.lintCommand ||
      '',
    buildCommand:
      currentConfig.verification.buildCommand?.trim() ||
      detectedVerification.buildCommand ||
      ''
  };

  const nextConfig = createDefaultConfig({
    ...currentConfig,
    language: selectedLangCode,
    defaultMode: selectedMode,
    tools: finalTools.map((tool) => tool.id),
    workflow: {
      ...currentConfig.workflow,
      gitignoreAdapters:
        options.gitignoreAdapters ?? Boolean(currentConfig.workflow.gitignoreAdapters),
      localOnly: options.local ?? Boolean(currentConfig.workflow.localOnly)
    },
    verification: mergedVerification
  });

  const specRoot = getSpecRuleRoot(projectRoot);
  const livingSpecsDir = getLivingSpecsDir(projectRoot);
  const changesDir = getChangesDir(projectRoot);
  const archiveDir = getArchiveDir(projectRoot);
  const projectDocPath = getProjectDocPath(projectRoot);

  // Pre-flight symlink/junction containment guard BEFORE any directory or file write
  assertSafeProjectPath(projectRoot, specRoot);
  assertSafeProjectPath(projectRoot, livingSpecsDir);
  assertSafeProjectPath(projectRoot, changesDir);
  assertSafeProjectPath(projectRoot, archiveDir);
  assertSafeProjectPath(projectRoot, projectDocPath);

  fs.mkdirSync(specRoot, { recursive: true });
  fs.mkdirSync(livingSpecsDir, { recursive: true });
  fs.mkdirSync(changesDir, { recursive: true });
  fs.mkdirSync(archiveDir, { recursive: true });

  saveConfig(projectRoot, nextConfig);

  // Never silently auto-trust repository commands (prevents clone + init supply-chain RCE).
  // In interactive TTY sessions without --yes, explicitly ask the user [y/N] (default N).
  const initCmds = [
    mergedVerification.testCommand,
    mergedVerification.lintCommand,
    mergedVerification.buildCommand
  ].filter(Boolean);
  let trustedOnInit = false;
  if (initCmds.length > 0 && canPromptInteractive({ yes: options.yes })) {
    console.log(ansi.yellow(`\n! ${t(displayLang, 'verifyUntrustedTitle')}`));
    for (const cmd of initCmds) {
      console.log(`    $ ${ansi.cyan(cmd)}`);
    }
    const trustRl = readline.createInterface({ input, output });
    try {
      const trustAns = (
        await trustRl.question(`${t(displayLang, 'verifyTrustPrompt')} [y/N]: `)
      )
        .trim()
        .toLowerCase();
      if (trustAns === 'y' || trustAns === 'yes') {
        trustVerificationCommands(projectRoot, initCmds);
        trustedOnInit = true;
      }
    } catch {
      // Fail closed if trust store is unwritable
    } finally {
      trustRl.close();
    }
  }

  assertSafeProjectPath(projectRoot, projectDocPath);
  if (!fs.existsSync(projectDocPath)) {
    fs.writeFileSync(projectDocPath, renderProjectDocTemplate(displayLang), 'utf8');
  }

  const installResult = installToolAdapters({
    projectRoot,
    config: nextConfig,
    tools: finalTools,
    useSymlink: Boolean(options.symlink),
    gitignoreAdapters: Boolean(nextConfig.workflow.gitignoreAdapters),
    localOnly: Boolean(nextConfig.workflow.localOnly)
  });

  console.log(ansi.green(`✔ ${t(displayLang, 'initSuccess')}\n`));
  console.log(
    `  ${ansi.bold(t(displayLang, 'createdDirs'))}: specrule/{specs,changes,changes/archive,config.yaml,project.md}`
  );
  console.log(
    `  ${ansi.bold(t(displayLang, 'installedTools'))}: ${finalTools.map((tool) => tool.id).join(', ')}`
  );
  console.log(
    `  ${ansi.bold(t(displayLang, 'syncedFiles'))}: ${installResult.syncedSkillDirs.length} skill dir(s), ${installResult.writtenFiles.length} rule/command/hook file(s), ${installResult.updatedInstructionFiles.length} instruction file(s)`
  );

  const configuredVerifyCmds = [
    mergedVerification.testCommand ? `test="${mergedVerification.testCommand}"` : '',
    mergedVerification.lintCommand ? `lint="${mergedVerification.lintCommand}"` : '',
    mergedVerification.buildCommand ? `build="${mergedVerification.buildCommand}"` : ''
  ].filter(Boolean);
  if (configuredVerifyCmds.length > 0) {
    console.log(
      `  ${ansi.bold(t(displayLang, 'detectedVerifyCmds'))}: ${configuredVerifyCmds.join(' | ')}`
    );
    if (!trustedOnInit) {
      console.log(`  ${ansi.dim(t(displayLang, 'initTrustHint'))}`);
    }
  }

  for (const notice of filteredInit.notices) {
    console.warn(ansi.yellow(`  ! ${notice}`));
  }
  for (const warn of installResult.warnings) {
    console.warn(ansi.yellow(`  ! ${warn}`));
  }

  console.log(`\n${ansi.bold(t(displayLang, 'nextStepsTitle'))}:`);
  console.log(`  1. ${t(displayLang, 'nextStepExplore')}`);
  console.log(`  2. ${t(displayLang, 'nextStepNew')}`);
  console.log(`  3. ${t(displayLang, 'nextStepStatus')}\n`);
}
