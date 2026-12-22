import type { ToolTier } from '../types.js';
import {
  detectToolsInWorkspace,
  getToolsByTier,
  TOOL_ADAPTERS
} from '../adapters/registry.js';
import { ansi } from '../core/ansi.js';
import { configExists, loadConfig } from '../core/config.js';
import { resolveLanguage, t } from '../i18n/index.js';

export interface ToolsCommandOptions {
  json?: boolean;
  lang?: string;
  cwd?: string;
}

export function runToolsCommand(options: ToolsCommandOptions): void {
  const projectRoot = options.cwd ?? process.cwd();
  const hasCfg = configExists(projectRoot);
  const config = loadConfig(projectRoot);
  const lang = resolveLanguage(config.language, options.lang);
  const detected = new Set(detectToolsInWorkspace(projectRoot));
  const configured = new Set(hasCfg ? config.tools : []);

  if (options.json) {
    const data = TOOL_ADAPTERS.map((tool) => ({
      ...tool,
      experimental: tool.maturity !== 'verified',
      detected: detected.has(tool.id),
      configured: configured.has(tool.id)
    }));
    console.log(JSON.stringify({ tools: data }, null, 2));
    return;
  }

  console.log(`\n${ansi.bold(t(lang, 'toolsTitle'))} (${TOOL_ADAPTERS.length})\n`);

  const tiers: Array<{ tier: ToolTier; heading: string }> = [
    { tier: 'flagship', heading: t(lang, 'tierFlagship') },
    { tier: 'mainstream', heading: t(lang, 'tierMainstream') },
    { tier: 'china', heading: t(lang, 'tierChina') },
    { tier: 'universal', heading: t(lang, 'tierUniversal') }
  ];

  for (const { tier, heading } of tiers) {
    console.log(ansi.bold(ansi.cyan(heading)));
    for (const tool of getToolsByTier(tier)) {
      const maturityTag =
        tool.maturity === 'verified'
          ? ansi.green(t(lang, 'verifiedTag'))
          : ansi.dim(
              lang === 'zh-CN'
                ? `${t(lang, 'communityTag')}·实验性/未真机实测`
                : `${t(lang, 'communityTag')}/experimental (unverified)`
            );
      const tags: string[] = [maturityTag];
      if (configured.has(tool.id)) tags.push(ansi.cyan(t(lang, 'configuredTag')));
      if (detected.has(tool.id)) tags.push(ansi.yellow(t(lang, 'detectedTag')));
      const tagStr = ` [${tags.join(', ')}]`;
      const desc = lang === 'zh-CN' ? tool.descriptionZh : tool.description;
      console.log(`  - ${ansi.bold(tool.id.padEnd(12))} ${desc}${tagStr}`);
    }
    console.log('');
  }
}
