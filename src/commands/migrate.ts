import { resolveCommandProjectRoot } from '../core/paths.js';
import { ansi } from '../core/ansi.js';
import { migrateFromOpenSpec } from '../core/change-manager.js';
import { configExists, createDefaultConfig, loadConfig, saveConfig } from '../core/config.js';
import { resolveLanguage, t } from '../i18n/index.js';

export interface MigrateCommandOptions {
  dryRun?: boolean;
  lang?: string;
  cwd?: string;
}

export function runMigrateCommand(options: MigrateCommandOptions): void {
  const projectRoot = resolveCommandProjectRoot(options.cwd);
  const config = loadConfig(projectRoot);
  const lang = resolveLanguage(config.language, options.lang);

  const result = migrateFromOpenSpec(projectRoot, {
    dryRun: Boolean(options.dryRun)
  });

  if (!result.found) {
    console.log(ansi.yellow(t(lang, 'migrateNoOpenSpec')));
    return;
  }

  if (!options.dryRun && !configExists(projectRoot)) {
    saveConfig(projectRoot, createDefaultConfig({ language: config.language }));
  }

  if (result.dryRun) {
    console.log(ansi.yellow(`ℹ ${t(lang, 'archiveDryRun')}`));
  }

  console.log(ansi.green(`✔ ${t(lang, 'migrateSuccess')}`));
  console.log(
    `  specs: ${result.copiedSpecs}, active changes: ${result.copiedChanges}, archived changes: ${result.copiedArchives}`
  );
}
