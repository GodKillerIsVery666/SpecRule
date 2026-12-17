import { ansi } from '../core/ansi.js';
import { configExists, loadConfig } from '../core/config.js';
import { querySpecContext } from '../core/spec-index.js';
import { resolveLanguage, t } from '../i18n/index.js';

export interface ContextCommandOptions {
  maxLines?: string;
  json?: boolean;
  lang?: string;
  cwd?: string;
}

export function runContextCommand(
  paths: string[],
  options: ContextCommandOptions
): void {
  const projectRoot = options.cwd ?? process.cwd();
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
    const result = querySpecContext(projectRoot, paths, { lang, maxLines });
    if (options.json) {
      console.log(JSON.stringify(result, null, 2));
      return;
    }
    console.log(`\n${result.renderedText}\n`);
  } catch (err) {
    console.error(ansi.red(err instanceof Error ? err.message : String(err)));
    process.exitCode = 1;
  }
}
