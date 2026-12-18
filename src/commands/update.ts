import { installToolAdapters } from '../adapters/installer.js';
import { resolveToolSelection } from '../adapters/registry.js';
import { ansi } from '../core/ansi.js';
import { configExists, loadConfig, saveConfig } from '../core/config.js';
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
  const projectRoot = options.cwd ?? process.cwd();
  if (!configExists(projectRoot)) {
    const lang = resolveLanguage(undefined, options.lang);
    console.error(ansi.red(t(lang, 'notInitialized')));
    process.exitCode = 1;
    return;
  }

  const config = loadConfig(projectRoot);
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
}
