import { resolveCommandProjectRoot } from '../core/paths.js';
import { installToolAdapters, isGitTrackedFile } from '../adapters/installer.js';
import { resolveToolSelection } from '../adapters/registry.js';
import { ansi } from '../core/ansi.js';
import { configExists, loadConfigSafe, saveConfig } from '../core/config.js';
import { syncExternalStoresIntoSpecIndex } from '../core/spec-index.js';
import { isValidStoreName, syncSpecStores } from '../core/stores.js';
import { normalizeLanguageCode, resolveLanguage, t } from '../i18n/index.js';

export interface UpdateCommandOptions {
  tools?: string;
  lang?: string;
  symlink?: boolean;
  gitignoreAdapters?: boolean;
  local?: boolean;
  cwd?: string;
}

export function runUpdateCommand(options: UpdateCommandOptions): void {
  const projectRoot = resolveCommandProjectRoot(options.cwd);
  if (!configExists(projectRoot)) {
    const lang = resolveLanguage(undefined, options.lang);
    console.error(ansi.red(t(lang, 'notInitialized')));
    process.exitCode = 1;
    return;
  }

  const { config, parseError } = loadConfigSafe(projectRoot);
  if (parseError) {
    console.error(
      ansi.red(
        `✖ Invalid YAML syntax in specrule/config.yaml: ${parseError}. Fix it before running \`specrule update\`.`
      )
    );
    process.exitCode = 1;
    return;
  }
  if (options.lang) {
    config.language = normalizeLanguageCode(options.lang);
  }

  const toolTokens = options.tools
    ? options.tools.split(',').map((s) => s.trim())
    : config.tools;
  const { tools, unknown } = resolveToolSelection(toolTokens);
  if (unknown.length > 0) {
    console.warn(
      ansi.yellow(`Warning: unknown tool ID(s) ignored: ${unknown.join(', ')}`)
    );
  }
  if (options.tools && tools.length === 0 && unknown.length > 0) {
    console.error(
      ansi.red(
        `✖ No valid AI tool matched "--tools ${options.tools}" (unknown: ${unknown.join(', ')}). Preserving existing specrule/config.yaml.`
      )
    );
    process.exitCode = 1;
    return;
  }

  const nextLocalOnly =
    typeof options.local === 'boolean'
      ? options.local
      : Boolean(config.workflow.localOnly);
  if (nextLocalOnly && isGitTrackedFile(projectRoot, 'specrule/config.yaml')) {
    console.error(
      ansi.red(
        '✖ Cannot enable --local mode because specrule/config.yaml is already Git-tracked. Use standard team mode (without --local) or untrack specrule/config.yaml first.'
      )
    );
    process.exitCode = 1;
    return;
  }

  const invalidStores = (config.stores ?? []).filter((s) => !isValidStoreName(s.name));
  if (invalidStores.length > 0) {
    console.error(
      ansi.red(
        `✖ [STORE_SYNC_FAILED] Invalid store name(s) in specrule/config.yaml: ${invalidStores.map((s) => s.name).join(', ')}. Use alphanumeric characters, hyphens, and underscores only.`
      )
    );
    process.exitCode = 1;
    return;
  }

  const finalTools =
    tools.length > 0 ? tools : resolveToolSelection(['universal']).tools;
  config.tools = finalTools.map((tool) => tool.id);
  if (typeof options.gitignoreAdapters === 'boolean') {
    config.workflow.gitignoreAdapters = options.gitignoreAdapters;
  }
  if (typeof options.local === 'boolean') {
    config.workflow.localOnly = options.local;
  }
  saveConfig(projectRoot, config);

  const installResult = installToolAdapters({
    projectRoot,
    config,
    tools: finalTools,
    useSymlink: Boolean(options.symlink),
    gitignoreAdapters: Boolean(config.workflow.gitignoreAdapters),
    localOnly: Boolean(config.workflow.localOnly)
  });

  const lang = resolveLanguage(config.language, options.lang);
  console.log(ansi.green(`✔ ${t(lang, 'updateSuccess')}`));
  console.log(
    `  ${ansi.bold(t(lang, 'installedTools'))}: ${finalTools.map((tool) => tool.id).join(', ')}`
  );
  console.log(
    `  ${ansi.bold(t(lang, 'syncedFiles'))}: ${installResult.syncedSkillDirs.length} skill dir(s), ${installResult.writtenFiles.length} file(s), ${installResult.updatedInstructionFiles.length} instruction file(s)`
  );

  for (const warn of installResult.warnings) {
    console.warn(ansi.yellow(`  ! ${warn}`));
  }

  const storeRes = syncSpecStores(projectRoot, config);
  syncExternalStoresIntoSpecIndex(projectRoot, config);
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
