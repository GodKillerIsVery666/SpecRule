import path from 'node:path';
import type { WorkflowMode } from '../types.js';
import { ansi } from '../core/ansi.js';
import { upgradeChangeMode } from '../core/change-manager.js';
import { configExists, loadConfig } from '../core/config.js';
import { toPosixPath, resolveCommandProjectRoot } from '../core/paths.js';
import { resolveLanguage, t } from '../i18n/index.js';

export interface ModeCommandOptions {
  capability?: string;
  json?: boolean;
  lang?: string;
  cwd?: string;
}

export function runModeCommand(
  changeId: string,
  targetModeRaw: string,
  options: ModeCommandOptions
): void {
  const projectRoot = resolveCommandProjectRoot(options.cwd);
  const config = loadConfig(projectRoot);
  const lang = resolveLanguage(config.language, options.lang);

  if (!configExists(projectRoot)) {
    console.error(ansi.red(t(lang, 'notInitialized')));
    process.exitCode = 1;
    return;
  }

  const normalized = targetModeRaw.trim().toLowerCase();
  if (normalized !== 'full' && normalized !== 'quick') {
    console.error(ansi.red(`Invalid mode "${targetModeRaw}". Use "full" or "quick".`));
    process.exitCode = 1;
    return;
  }

  try {
    const result = upgradeChangeMode(projectRoot, changeId, normalized as WorkflowMode, {
      capability: options.capability,
      lang
    });

    if (options.json) {
      console.log(JSON.stringify(result, null, 2));
      return;
    }

    if (result.previousMode === result.mode) {
      console.log(ansi.dim(`Change "${changeId}" is already in ${result.mode} mode.`));
      return;
    }

    console.log(
      ansi.green(
        `✔ ${t(lang, 'modeUpgraded')} — ${changeId} (${result.previousMode} → ${result.mode})`
      )
    );
    for (const file of result.createdFiles) {
      console.log(`  + ${toPosixPath(path.relative(projectRoot, file))}`);
    }
  } catch (err) {
    console.error(ansi.red(err instanceof Error ? err.message : String(err)));
    process.exitCode = 1;
  }
}
