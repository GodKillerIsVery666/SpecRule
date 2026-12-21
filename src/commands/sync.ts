import { resolveCommandProjectRoot } from '../core/paths.js';
import { ansi } from '../core/ansi.js';
import { syncChangeSpecs } from '../core/change-manager.js';
import { configExists, loadConfig } from '../core/config.js';
import { syncExternalStoresIntoSpecIndex } from '../core/spec-index.js';
import { syncSpecStores } from '../core/stores.js';
import { resolveLanguage, t } from '../i18n/index.js';

export interface SyncCommandOptions {
  stores?: boolean;
  dryRun?: boolean;
  force?: boolean;
  json?: boolean;
  lang?: string;
  cwd?: string;
}

export function runSyncCommand(
  changeId: string | undefined,
  options: SyncCommandOptions
): void {
  const projectRoot = resolveCommandProjectRoot(options.cwd);
  const config = loadConfig(projectRoot);
  const lang = resolveLanguage(config.language, options.lang);

  if (!configExists(projectRoot)) {
    console.error(ansi.red(t(lang, 'notInitialized')));
    process.exitCode = 1;
    return;
  }

  if (options.stores) {
    try {
      const storeResult = syncSpecStores(projectRoot, config);
      syncExternalStoresIntoSpecIndex(projectRoot, config);
      if (options.json) {
        console.log(JSON.stringify(storeResult, null, 2));
        if (!storeResult.ok) process.exitCode = 1;
        return;
      }
      if (storeResult.items.length === 0) {
        console.log(
          ansi.dim(
            lang === 'zh-CN'
              ? '未在 specrule/config.yaml 中配置任何共享规范库（stores）。'
              : 'No shared spec stores configured in specrule/config.yaml.'
          )
        );
        return;
      }
      const syncedCount = storeResult.items.filter((i) => i.status === 'synced').length;
      const fallbackCount = storeResult.items.filter((i) => i.status === 'cached-fallback').length;
      const failedCount = storeResult.items.filter((i) => i.status === 'failed').length;
      for (const item of storeResult.items) {
        if (item.status === 'synced') {
          console.log(ansi.green(`  ✔ store:${item.name} synced (@${item.sha ?? 'ok'})`));
        } else if (item.status === 'cached-fallback') {
          console.warn(ansi.yellow(`  ! store:${item.name} ${item.message ?? 'using cached snapshot'}`));
        } else {
          console.error(ansi.red(`  ✖ store:${item.name} ${item.message ?? 'sync failed'}`));
        }
      }
      console.log(
        ansi.dim(
          lang === 'zh-CN'
            ? `Shared stores: ${syncedCount}/${storeResult.items.length} synced${fallbackCount > 0 ? `, ${fallbackCount} cached-fallback` : ''}${failedCount > 0 ? `, ${failedCount} failed` : ''}（提示：\`specrule update\` 也会同步 stores 与适配器）`
            : `Shared stores: ${syncedCount}/${storeResult.items.length} synced${fallbackCount > 0 ? `, ${fallbackCount} cached-fallback` : ''}${failedCount > 0 ? `, ${failedCount} failed` : ''} (tip: \`specrule update\` also syncs stores and adapters)`
        )
      );
      if (!storeResult.ok) {
        process.exitCode = 1;
      }
    } catch (err) {
      console.error(ansi.red(err instanceof Error ? err.message : String(err)));
      process.exitCode = 1;
    }
    return;
  }

  if (!changeId) {
    console.error(
      ansi.red(
        lang === 'zh-CN'
          ? '✖ 缺少 <change-id> 参数（若需同步共享规范库，请运行 `specrule sync --stores` 或 `specrule update`）。'
          : '✖ Missing <change-id> argument (pass `--stores` or run `specrule update` to sync shared spec stores).'
      )
    );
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
