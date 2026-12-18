import { uninstallToolAdapters } from '../adapters/installer.js';
import { ansi } from '../core/ansi.js';
import { configExists, loadConfigSafe } from '../core/config.js';
import { resolveLanguage, t } from '../i18n/index.js';

export interface UninstallCommandOptions {
  purgeSpecs?: boolean;
  json?: boolean;
  lang?: string;
  cwd?: string;
}

export function runUninstallCommand(options: UninstallCommandOptions): void {
  const projectRoot = options.cwd ?? process.cwd();
  const { config, parseError } = loadConfigSafe(projectRoot);
  if (configExists(projectRoot) && parseError) {
    const msg = `Invalid YAML syntax in specrule/config.yaml: ${parseError}. Aborting uninstall to avoid damaging tracked files.`;
    if (options.json) {
      console.log(JSON.stringify({ error: { code: 'CONFIG_PARSE_ERROR', message: msg } }, null, 2));
    } else {
      console.error(ansi.red(`✖ ${msg}`));
    }
    process.exitCode = 1;
    return;
  }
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
