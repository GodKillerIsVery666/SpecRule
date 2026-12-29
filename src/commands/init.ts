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
  getConfigPath,
  getLivingSpecsDir,
  getProjectDocPath,
  getSpecRuleRoot
} from '../core/paths.js';
import { assertSafeProjectPath } from '../core/safe-path.js';
import { renderProjectDocTemplate } from '../core/templates.js';
import { filterDetectedInitVerification } from '../core/toolchain-probe.js';
import { trustAdditionalVerificationCommands } from '../core/trust.js';
import { detectMultiModuleManualProbeAdvice } from '../core/probe-runner/multimodule-advisor.js';
import {
  normalizeLanguageCode,
  resolveLanguage,
  t
} from '../i18n/index.js';
import { canPromptInteractive } from '../core/interactive-tty.js';
import {
  inspectMultiModuleProbeConfigState,
  runProbeSetupWizard,
  type ProbeSetupPromptFn
} from './doctor-probe-setup.js';

export interface InitCommandOptions {
  tools?: string;
  lang?: string;
  mode?: string;
  symlink?: boolean;
  gitignoreAdapters?: boolean;
  local?: boolean;
  yes?: boolean;
  cwd?: string;
  /** Internal test seam for deterministic interactive multi-module probe setup tests. */
  _probeSetupTestHooks?: {
    promptFn: ProbeSetupPromptFn;
    interactive?: boolean;
    trustStorePath?: string;
  };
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
  assertSafeProjectPath(projectRoot, getSpecRuleRoot(projectRoot));
  assertSafeProjectPath(projectRoot, getConfigPath(projectRoot));
  const existing = configExists(projectRoot);
  const loaded = existing
    ? loadConfigSafe(projectRoot)
    : { config: createDefaultConfig(), parseError: null, configErrors: [], configWarnings: [] };
  if (existing && (loaded.parseError || loaded.configErrors.length > 0)) {
    const errDetail = loaded.parseError
      ? `Invalid YAML syntax in specrule/config.yaml: ${loaded.parseError}`
      : `INVALID_CONFIG in specrule/config.yaml: ${loaded.configErrors.join('; ')}`;
    console.error(
      ansi.red(`✖ ${errDetail}. Fix it before running \`specrule init\`.`)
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
    ...currentConfig.verification,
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
        trustAdditionalVerificationCommands(projectRoot, initCmds);
        trustedOnInit = true;
      }
    } catch {
      // Fail closed if trust store is unwritable
    } finally {
      trustRl.close();
    }
  }

  const multiModAdvice = detectMultiModuleManualProbeAdvice(projectRoot);
  const probeCfgState = inspectMultiModuleProbeConfigState(nextConfig.verification);
  let multiModInitHint: string | null = null;
  let multiModConfiguredNote: string | null = null;
  if (multiModAdvice.detected) {
    if (probeCfgState.state === 'partial') {
      multiModInitHint =
        displayLang === 'zh-CN'
          ? `检测到多模块探针配置不完整（缺少 verification.${probeCfgState.missingField}）；请运行 \`specrule doctor --setup-probe\` 补全配置。`
          : `Incomplete multi-module probe config (missing verification.${probeCfgState.missingField}); run \`specrule doctor --setup-probe\` to complete setup.`;
    } else if (probeCfgState.state === 'empty') {
      const canInteractiveProbe =
        !options.yes &&
        (options._probeSetupTestHooks !== undefined
          ? Boolean(options._probeSetupTestHooks.interactive)
          : canPromptInteractive({ yes: options.yes }));
      if (canInteractiveProbe) {
        const setupRes = await runProbeSetupWizard(projectRoot, {
          lang: displayLang,
          yes: options.yes,
          fromInit: true,
          promptFn: options._probeSetupTestHooks?.promptFn,
          interactive: options._probeSetupTestHooks?.interactive,
          trustStorePath: options._probeSetupTestHooks?.trustStorePath
        });
        if (setupRes.configured && setupRes.selected) {
          multiModConfiguredNote = setupRes.trusted
            ? displayLang === 'zh-CN'
              ? `probeTargetDir="${setupRes.selected.probeTargetDir}" | probeCommand="${setupRes.selected.probeCommand}"（已本机授信）`
              : `probeTargetDir="${setupRes.selected.probeTargetDir}" | probeCommand="${setupRes.selected.probeCommand}" (trusted)`
            : displayLang === 'zh-CN'
              ? `probeTargetDir="${setupRes.selected.probeTargetDir}" | probeCommand="${setupRes.selected.probeCommand}"（未授信；执行前请运行 \`specrule probe <change-id> --trust\`）`
              : `probeTargetDir="${setupRes.selected.probeTargetDir}" | probeCommand="${setupRes.selected.probeCommand}" (not yet trusted — run \`specrule probe <change-id> --trust\`)`;
        } else {
          multiModInitHint =
            displayLang === 'zh-CN'
              ? `检测到多模块/编译型工程（${multiModAdvice.kind}）；如需配置盲探针请运行 \`specrule doctor --setup-probe\`。`
              : `Multi-module / compiled layout detected (${multiModAdvice.kind}); run \`specrule doctor --setup-probe\` whenever you want to configure manual-cmd probes.`;
        }
      } else {
        multiModInitHint =
          displayLang === 'zh-CN'
            ? `检测到多模块/编译型工程（${multiModAdvice.kind}，未自动猜选模块）；请运行 \`specrule doctor --setup-probe\` 交互式配置盲探针。`
            : `Multi-module / compiled layout detected (${multiModAdvice.kind}; no module auto-selected); run \`specrule doctor --setup-probe\` to configure manual-cmd probes.`;
      }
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

  if (multiModConfiguredNote) {
    console.log(`  ${ansi.bold('Multi-module probe')}: ${multiModConfiguredNote}`);
  }
  if (multiModInitHint) {
    console.log(ansi.yellow(`  ! ${multiModInitHint}`));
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
