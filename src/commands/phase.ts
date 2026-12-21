import { resolveCommandProjectRoot } from '../core/paths.js';
import { ansi } from '../core/ansi.js';
import { configExists, loadConfig } from '../core/config.js';
import { buildPhaseBrief } from '../core/phase-brief.js';
import { resolveLanguage, t } from '../i18n/index.js';

export interface PhaseCommandOptions {
  brief?: boolean;
  json?: boolean;
  lang?: string;
  cwd?: string;
}

export function runPhaseCommand(
  changeId: string | undefined,
  options: PhaseCommandOptions
): void {
  const projectRoot = resolveCommandProjectRoot(options.cwd);
  const config = loadConfig(projectRoot);
  const lang = resolveLanguage(config.language, options.lang);

  if (!configExists(projectRoot)) {
    console.error(ansi.red(t(lang, 'notInitialized')));
    process.exitCode = 1;
    return;
  }

  try {
    const card = buildPhaseBrief(projectRoot, changeId, lang);
    if (options.json) {
      console.log(JSON.stringify(card, null, 2));
      return;
    }
    console.log(`\n${card.renderedText}\n`);
  } catch (err) {
    console.error(ansi.red(err instanceof Error ? err.message : String(err)));
    process.exitCode = 1;
  }
}
