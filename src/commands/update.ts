import { getConfigPath, getSpecRuleRoot, resolveCommandProjectRoot } from '../core/paths.js';
import { installToolAdapters, isGitTrackedFile } from '../adapters/installer.js';
import { resolveToolSelection } from '../adapters/registry.js';
import { ansi } from '../core/ansi.js';
import { configExists, loadConfigSafe, saveConfig } from '../core/config.js';
import { getSpecIndexPath } from '../core/spec-index/helpers.js';
import { syncExternalStoresIntoSpecIndex } from '../core/spec-index.js';
import {
  getStoresCacheRoot,
  getStoresLockPath,
  isValidStoreName,
  syncSpecStores
} from '../core/stores.js';
import { normalizeLanguageCode, resolveLanguage, t } from '../i18n/index.js';
import { hasUnsafeSymlinkPath } from './doctor-spec-index.js';

export interface UpdateCommandOptions {
  tools?: string;
  lang?: string;
  symlink?: boolean;
  gitignoreAdapters?: boolean;
  local?: boolean;
  dryRun?: boolean;
  force?: boolean;
  json?: boolean;
  cwd?: string;
}

export function runUpdateCommand(options: UpdateCommandOptions): void {
  const projectRoot = resolveCommandProjectRoot(options.cwd);
  const emitError = (code: string, message: string): void => {
    if (options.json) {
      console.log(JSON.stringify({ ok: false, code, error: message }, null, 2));
    } else {
      console.error(ansi.red(message));
    }
    process.exitCode = 1;
  };

  const protectedPaths = [
    getSpecRuleRoot(projectRoot),
    getConfigPath(projectRoot),
    getStoresCacheRoot(projectRoot),
    getStoresLockPath(projectRoot),
    getSpecIndexPath(projectRoot)
  ];
  if (protectedPaths.some((p) => hasUnsafeSymlinkPath(projectRoot, p))) {
    emitError(
      'UPDATE_SYMLINK_ESCAPE',
      '✖ [UPDATE_SYMLINK_ESCAPE] Refusing to run `specrule update` when specrule/, config.yaml, .stores/, stores.lock, or spec-index.json traverses a symbolic link or junction.'
    );
    return;
  }

  if (!configExists(projectRoot)) {
    const lang = resolveLanguage(undefined, options.lang);
    emitError('NOT_INITIALIZED', t(lang, 'notInitialized'));
    return;
  }

  const { config, parseError, configErrors, configWarnings } = loadConfigSafe(projectRoot);
  if (parseError || configErrors.length > 0) {
    emitError(
      'INVALID_CONFIG',
      `✖ Invalid specrule/config.yaml: ${parseError ?? configErrors.join('; ')}. Fix it before running \`specrule update\`.`
    );
    return;
  }
  if (options.lang) {
    config.language = normalizeLanguageCode(options.lang);
  }

  const toolTokens =
    options.tools !== undefined
      ? options.tools.split(',').map((s) => s.trim())
      : config.tools;
  const { tools, unknown } = resolveToolSelection(toolTokens);
  if (unknown.length > 0 && !options.json) {
    console.warn(
      ansi.yellow(`Warning: unknown tool ID(s) ignored: ${unknown.join(', ')}`)
    );
  }
  if (options.tools !== undefined && tools.length === 0) {
    emitError(
      'INVALID_TOOLS',
      `✖ No valid AI tool matched "--tools ${options.tools}"${unknown.length > 0 ? ` (unknown: ${unknown.join(', ')})` : ''}. Preserving existing specrule/config.yaml.`
    );
    return;
  }

  const nextLocalOnly =
    typeof options.local === 'boolean'
      ? options.local
      : Boolean(config.workflow.localOnly);
  if (nextLocalOnly && isGitTrackedFile(projectRoot, 'specrule/config.yaml')) {
    emitError(
      'LOCAL_MODE_CONFLICT',
      '✖ Cannot enable --local mode because specrule/config.yaml is already Git-tracked. Use standard team mode (without --local) or untrack specrule/config.yaml first.'
    );
    return;
  }

  const invalidStores = (config.stores ?? []).filter((s) => !isValidStoreName(s.name));
  if (invalidStores.length > 0) {
    emitError(
      'STORE_SYNC_FAILED',
      `✖ [STORE_SYNC_FAILED] Invalid store name(s) in specrule/config.yaml: ${invalidStores.map((s) => s.name).join(', ')}. Use alphanumeric characters, hyphens, and underscores only.`
    );
    return;
  }

  const dryRun = Boolean(options.dryRun);
  const force = Boolean(options.force);
  const finalTools =
    tools.length > 0 ? tools : resolveToolSelection(['universal']).tools;
  config.tools = finalTools.map((tool) => tool.id);
  if (typeof options.gitignoreAdapters === 'boolean') {
    config.workflow.gitignoreAdapters = options.gitignoreAdapters;
  }
  if (typeof options.local === 'boolean') {
    config.workflow.localOnly = options.local;
  }

  const installResult = installToolAdapters({
    projectRoot,
    config,
    tools: finalTools,
    useSymlink: Boolean(options.symlink),
    gitignoreAdapters: Boolean(config.workflow.gitignoreAdapters),
    localOnly: Boolean(config.workflow.localOnly),
    dryRun,
    protectUserEdits: !force,
    onBeforeWriteProtocol: dryRun ? undefined : () => saveConfig(projectRoot, config)
  });

  if (dryRun) {
    const payload = {
      dryRun: true,
      force,
      tools: finalTools.map((tool) => tool.id),
      unknownTools: unknown,
      syncedSkillDirs: installResult.syncedSkillDirs,
      created: installResult.createdFiles ?? [],
      updated: installResult.updatedFiles ?? [],
      unchanged: installResult.unchangedFiles ?? [],
      skippedModified: installResult.skippedModifiedFiles ?? [],
      pruned: installResult.prunedPaths,
      warnings: [...configWarnings, ...installResult.warnings]
    };
    if (options.json) {
      console.log(JSON.stringify(payload, null, 2));
      return;
    }
    const lang = resolveLanguage(config.language, options.lang);
    const isZh = lang === 'zh-CN';
    console.log(
      ansi.cyan(
        isZh
          ? 'ℹ [Dry-Run 预演] 未写入任何文件 — 计划更新摘要：'
          : 'ℹ [Dry-Run] No files written — planned update summary:'
      )
    );
    console.log(
      `  created=${payload.created.length}, updated=${payload.updated.length}, unchanged=${payload.unchanged.length}, skippedModified=${payload.skippedModified.length}, pruned=${payload.pruned.length}`
    );
    const printBucket = (label: string, items: string[]) => {
      if (items.length === 0) return;
      console.log(`  ${label} (${items.length}):`);
      for (const rel of items.slice(0, 20)) {
        console.log(`    - ${rel}`);
      }
      if (items.length > 20) {
        console.log(`    - ... (+${items.length - 20} more; use --json for full list)`);
      }
    };
    printBucket(isZh ? '受保护跳过 (skippedModified)' : 'Protected skipped (skippedModified)', payload.skippedModified);
    printBucket(isZh ? '计划新建 (created)' : 'Planned create (created)', payload.created);
    printBucket(isZh ? '计划更新 (updated)' : 'Planned update (updated)', payload.updated);
    printBucket(isZh ? '计划清理 (pruned)' : 'Planned prune (pruned)', payload.pruned);
    for (const warn of payload.warnings) {
      console.warn(ansi.yellow(`  ! ${warn}`));
    }
    return;
  }

  const storeRes = syncSpecStores(projectRoot, config);
  if (storeRes.ok) {
    syncExternalStoresIntoSpecIndex(projectRoot, config);
  }

  if (options.json) {
    console.log(
      JSON.stringify(
        {
          dryRun: false,
          force,
          tools: finalTools.map((tool) => tool.id),
          unknownTools: unknown,
          syncedSkillDirs: installResult.syncedSkillDirs,
          writtenFiles: installResult.writtenFiles,
          updatedInstructionFiles: installResult.updatedInstructionFiles,
          created: installResult.createdFiles ?? [],
          updated: installResult.updatedFiles ?? [],
          unchanged: installResult.unchangedFiles ?? [],
          skippedModified: installResult.skippedModifiedFiles ?? [],
          pruned: installResult.prunedPaths,
          warnings: [...configWarnings, ...installResult.warnings, ...storeRes.warnings],
          storesOk: storeRes.ok,
          ...(storeRes.errors.length > 0 ? { storeErrors: storeRes.errors } : {})
        },
        null,
        2
      )
    );
    if (!storeRes.ok) process.exitCode = 1;
    return;
  }

  const lang = resolveLanguage(config.language, options.lang);
  if (storeRes.ok) {
    console.log(ansi.green(`✔ ${t(lang, 'updateSuccess')}`));
  } else {
    const isZh = lang === 'zh-CN';
    console.error(
      ansi.red(
        isZh
          ? '✖ [STORE_SYNC_FAILED] 适配器文件已刷新，但共享规范存储同步失败（未同步外部存储至索引）。'
          : '✖ [STORE_SYNC_FAILED] Adapter files refreshed, but shared store sync failed (external stores not synced to index).'
      )
    );
  }
  console.log(
    `  ${ansi.bold(t(lang, 'installedTools'))}: ${finalTools.map((tool) => tool.id).join(', ')}`
  );
  console.log(
    `  ${ansi.bold(t(lang, 'syncedFiles'))}: ${installResult.syncedSkillDirs.length} skill dir(s), ${installResult.writtenFiles.length} file(s), ${installResult.updatedInstructionFiles.length} instruction file(s)`
  );

  for (const warn of [...configWarnings, ...installResult.warnings]) {
    console.warn(ansi.yellow(`  ! ${warn}`));
  }

  if (config.stores && config.stores.length > 0) {
    const syncedCount = storeRes.items.filter((i) => i.status === 'synced').length;
    console.log(
      `  ${ansi.bold('Shared stores')}: ${syncedCount}/${storeRes.items.length} synced`
    );
    for (const w of storeRes.warnings) {
      console.warn(ansi.yellow(`  ! ${w}`));
    }
    if (!storeRes.ok) {
      for (const e of storeRes.errors) {
        console.error(ansi.red(`  ✖ [STORE_SYNC_FAILED] ${e}`));
      }
      process.exitCode = 1;
    }
  }
}
