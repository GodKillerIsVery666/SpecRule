import { resolveCommandProjectRoot } from '../core/paths.js';
import { ansi } from '../core/ansi.js';
import { configExists, loadConfig } from '../core/config.js';
import {
  querySpecContext,
  syncExternalStoresIntoSpecIndex
} from '../core/spec-index.js';
import { syncSpecStores } from '../core/stores.js';
import { resolveLanguage, t } from '../i18n/index.js';

export interface ContextCommandOptions {
  maxLines?: string;
  refreshStores?: boolean;
  json?: boolean;
  lang?: string;
  cwd?: string;
}

export function runContextCommand(
  paths: string[],
  options: ContextCommandOptions
): void {
  const projectRoot = resolveCommandProjectRoot(options.cwd);
  const config = loadConfig(projectRoot);
  const lang = resolveLanguage(config.language, options.lang);

  if (!configExists(projectRoot)) {
    console.error(ansi.red(t(lang, 'notInitialized')));
    process.exitCode = 1;
    return;
  }

  const parsedMax = options.maxLines ? Number(options.maxLines) : 80;
  const maxLines = Number.isFinite(parsedMax) && parsedMax >= 20 ? Math.floor(parsedMax) : 80;

  try {
    if (options.refreshStores && config.stores && config.stores.length > 0) {
      syncSpecStores(projectRoot, config);
      syncExternalStoresIntoSpecIndex(projectRoot, config);
    }

    const result = querySpecContext(projectRoot, paths, { lang, maxLines });
    const strictMissing =
      config.workflow.storesOnMissing === 'error' && result.missingStores.length > 0;
    if (options.json) {
      console.log(JSON.stringify(result, null, 2));
      if (strictMissing) process.exitCode = 1;
      return;
    }
    console.log(`\n${result.renderedText}\n`);
    if (strictMissing) {
      console.error(
        ansi.red(
          `✖ [STORE_SYNC_FAILED] Missing required shared store cache(s): ${result.missingStores.join(', ')}. Run \`specrule update\`.`
        )
      );
      process.exitCode = 1;
    }
  } catch (err) {
    console.error(ansi.red(err instanceof Error ? err.message : String(err)));
    process.exitCode = 1;
  }
}
