import { resolveCommandProjectRoot } from '../core/paths.js';
import { ansi } from '../core/ansi.js';
import {
  DEFAULT_STALE_CHANGE_DAYS,
  getChangeStaleDays,
  getChangeSummary,
  listActiveChangeIds,
  listArchivedChangeIds,
  listLivingSpecs
} from '../core/change-manager.js';
import { configExists, loadConfig } from '../core/config.js';
import { resolveLanguage, t } from '../i18n/index.js';

export interface ListCommandOptions {
  archived?: boolean;
  specs?: boolean;
  json?: boolean;
  lang?: string;
  cwd?: string;
}

export function runListCommand(options: ListCommandOptions): void {
  const projectRoot = resolveCommandProjectRoot(options.cwd);
  const config = loadConfig(projectRoot);
  const lang = resolveLanguage(config.language, options.lang);

  if (!configExists(projectRoot)) {
    console.error(ansi.red(t(lang, 'notInitialized')));
    process.exitCode = 1;
    return;
  }

  const staleThreshold =
    typeof config.workflow.staleDays === 'number' && config.workflow.staleDays >= 1
      ? Math.floor(config.workflow.staleDays)
      : DEFAULT_STALE_CHANGE_DAYS;
  const activeIds = listActiveChangeIds(projectRoot);
  const activeSummaries = activeIds.map((id) => {
    const summary = getChangeSummary(projectRoot, id);
    const staleDays = getChangeStaleDays(projectRoot, id);
    return {
      ...summary,
      staleDays,
      stale: staleDays >= staleThreshold
    };
  });
  const archivedIds = listArchivedChangeIds(projectRoot);
  const livingSpecs = listLivingSpecs(projectRoot);

  if (options.json) {
    console.log(
      JSON.stringify(
        {
          activeChanges: activeSummaries,
          archivedChanges: archivedIds,
          livingSpecs
        },
        null,
        2
      )
    );
    return;
  }

  if (options.archived) {
    console.log(ansi.bold(t(lang, 'archivedChangesTitle')));
    if (archivedIds.length === 0) {
      console.log(ansi.dim(`  ${t(lang, 'noArchivedChanges')}`));
    } else {
      for (const id of archivedIds) {
        console.log(`  - ${id}`);
      }
    }
    return;
  }

  if (!options.specs) {
    console.log(ansi.bold(t(lang, 'activeChangesTitle')));
    if (activeSummaries.length === 0) {
      console.log(ansi.dim(`  ${t(lang, 'noActiveChanges')}`));
    } else {
      for (const item of activeSummaries) {
        const progress = `${item.tasks.completed}/${item.tasks.total}`;
        const badge =
          item.phase === 'archive'
            ? ansi.green(item.phase)
            : ansi.cyan(item.phase);
        const staleBadge = item.stale
          ? ` ${ansi.yellow(`[STALE: ${item.staleDays}d]`)} ${ansi.dim(`(run: specrule abandon ${item.id} --reason "superseded")`)}`
          : '';
        console.log(
          `  - ${ansi.bold(item.id)} [${badge}] (${item.mode}) ${ansi.dim(`tasks: ${progress}`)} — ${item.title}${staleBadge}`
        );
      }
    }
    console.log('');
  }

  console.log(ansi.bold(t(lang, 'livingSpecsTitle')));
  if (livingSpecs.length === 0) {
    console.log(ansi.dim(`  ${t(lang, 'noLivingSpecs')}`));
  } else {
    for (const spec of livingSpecs) {
      console.log(
        `  - ${ansi.bold(spec.capability)} ${ansi.dim(`(${spec.requirementCount} reqs, ${spec.scenarioCount} scenarios)`)}`
      );
    }
  }
}
