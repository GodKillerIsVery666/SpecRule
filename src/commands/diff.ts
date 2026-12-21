import { resolveCommandProjectRoot } from '../core/paths.js';
import { ansi } from '../core/ansi.js';
import { configExists, loadConfig } from '../core/config.js';
import { previewChangeDiff } from '../core/diff.js';
import { resolveLanguage, t } from '../i18n/index.js';

export interface DiffCommandOptions {
  json?: boolean;
  lang?: string;
  cwd?: string;
}

export function runDiffCommand(
  changeId: string,
  options: DiffCommandOptions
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
    const previews = previewChangeDiff(projectRoot, changeId, {
      color: !options.json
    });

    if (options.json) {
      console.log(JSON.stringify({ changeId, capabilities: previews }, null, 2));
      if (previews.some((p) => p.errors.length > 0)) {
        process.exitCode = 1;
      }
      return;
    }

    if (previews.length === 0) {
      console.log(ansi.dim(t(lang, 'diffNoDeltas')));
      return;
    }

    console.log(`\n${ansi.bold(t(lang, 'diffTitle'))} — ${ansi.cyan(changeId)}\n`);
    for (const preview of previews) {
      const s = preview.stats;
      const badge = preview.isNewSpec ? ansi.green('[NEW SPEC]') : ansi.cyan('[UPDATE]');
      console.log(
        `${badge} ${ansi.bold(preview.capability)} (+${s.added} added, ~${s.modified} modified, -${s.removed} removed, ⇄${s.renamed} renamed)`
      );
      for (const err of preview.errors) {
        console.error(ansi.red(`  ✖ ${err}`));
        process.exitCode = 1;
      }
      for (const warn of preview.warnings) {
        console.warn(ansi.yellow(`  ! ${warn}`));
      }
      console.log(preview.unified);
      console.log('');
    }
  } catch (err) {
    console.error(ansi.red(err instanceof Error ? err.message : String(err)));
    process.exitCode = 1;
  }
}
