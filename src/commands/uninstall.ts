import { uninstallToolAdapters } from '../adapters/installer.js';
import { ansi } from '../core/ansi.js';
import { loadConfig } from '../core/config.js';
import { resolveLanguage, t } from '../i18n/index.js';

export interface UninstallCommandOptions {
  purgeSpecs?: boolean;
  json?: boolean;
  lang?: string;
  cwd?: string;
}

export function runUninstallCommand(options: UninstallCommandOptions): void {
  const projectRoot = options.cwd ?? process.cwd();
  const config = loadConfig(projectRoot);
  const lang = resolveLanguage(config.language, options.lang);

  const result = uninstallToolAdapters(projectRoot, {
    purgeSpecs: Boolean(options.purgeSpecs)
  });

  if (options.json) {
    console.log(JSON.stringify(result, null, 2));
    return;
  }

  console.log(
    ansi.green(
      `✔ ${result.purgedSpecsDir ? t(lang, 'uninstallPurged') : t(lang, 'uninstallSuccess')}`
    )
  );
  console.log(
    `  removed paths: ${result.removedPaths.length}, cleaned instruction files: ${result.cleanedInstructionFiles.length}`
  );
}
