import { ansi } from '../core/ansi.js';
import { syncChangeSpecs } from '../core/change-manager.js';
import { configExists, loadConfig } from '../core/config.js';
import { resolveLanguage, t } from '../i18n/index.js';

export interface SyncCommandOptions {
  dryRun?: boolean;
  force?: boolean;
  json?: boolean;
  lang?: string;
  cwd?: string;
}

export function runSyncCommand(
  changeId: string,
  options: SyncCommandOptions
): void {
  const projectRoot = options.cwd ?? process.cwd();
  const config = loadConfig(projectRoot);
  const lang = resolveLanguage(config.language, options.lang);

  if (!configExists(projectRoot)) {
    console.error(ansi.red(t(lang, 'notInitialized')));
    process.exitCode = 1;
    return;
  }

  try {
    const result = syncChangeSpecs(projectRoot, changeId, {
      dryRun: Boolean(options.dryRun),
      force: Boolean(options.force)
    });

    if (options.json) {
      console.log(JSON.stringify(result, null, 2));
      return;
    }

    if (result.dryRun) {
      console.log(ansi.yellow(`ℹ ${t(lang, 'archiveDryRun')}`));
    }

    if (result.mergedCapabilities.length === 0) {
      console.log(ansi.dim(t(lang, 'diffNoDeltas')));
      return;
    }

    console.log(ansi.bold(t(lang, 'deltaSummaryLabel')));
    for (const cap of result.mergedCapabilities) {
      const s = cap.stats;
      console.log(
        `  - ${ansi.cyan(cap.capability)}: +${s.added} added, ~${s.modified} modified, -${s.removed} removed, ⇄${s.renamed} renamed`
      );
      for (const w of cap.warnings) {
        console.warn(ansi.yellow(`    ! ${w}`));
      }
    }

    console.log(ansi.green(`✔ ${t(lang, 'syncSuccess')}`));
  } catch (err) {
    console.error(ansi.red(err instanceof Error ? err.message : String(err)));
    process.exitCode = 1;
  }
}
