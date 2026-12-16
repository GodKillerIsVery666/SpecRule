import path from 'node:path';
import { ansi } from '../core/ansi.js';
import { archiveChange } from '../core/change-manager.js';
import { configExists, loadConfig } from '../core/config.js';
import { toPosixPath } from '../core/paths.js';
import { resolveLanguage, t } from '../i18n/index.js';

export interface ArchiveCommandOptions {
  dryRun?: boolean;
  skipSpecs?: boolean;
  force?: boolean;
  lang?: string;
  cwd?: string;
}

export function runArchiveCommand(
  changeId: string,
  options: ArchiveCommandOptions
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
    const result = archiveChange(projectRoot, changeId, {
      dryRun: Boolean(options.dryRun),
      skipSpecs: Boolean(options.skipSpecs),
      force: Boolean(options.force)
    });

    if (result.dryRun) {
      console.log(ansi.yellow(`ℹ ${t(lang, 'archiveDryRun')}`));
    }

    if (!result.skippedSpecs && result.mergedCapabilities.length > 0) {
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
    }

    const relArchive = toPosixPath(path.relative(projectRoot, result.archiveDir));
    if (result.skippedSpecs) {
      console.log(ansi.green(`✔ ${t(lang, 'archiveSkippedSpecs')} -> ${relArchive}`));
    } else {
      console.log(ansi.green(`✔ ${t(lang, 'archiveSuccess')} -> ${relArchive}`));
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (msg.startsWith('VALIDATION_BLOCKED')) {
      console.error(ansi.red(t(lang, 'archiveBlockedValidation')));
      const details = msg.replace(/^VALIDATION_BLOCKED\n?/, '');
      if (details) console.error(details);
    } else if (msg.startsWith('TASKS_INCOMPLETE:')) {
      const progress = msg.split(':')[1] ?? '';
      console.error(ansi.red(`${t(lang, 'archiveBlockedTasks')} (${progress})`));
    } else {
      console.error(ansi.red(msg));
    }
    process.exitCode = 1;
  }
}
