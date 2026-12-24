import type { ToolAdapterDefinition, ToolEnforcementTier, ToolTier } from '../types.js';
import {
  detectToolsInWorkspace,
  getToolsByTier,
  TOOL_ADAPTERS
} from '../adapters/registry.js';
import { ansi } from '../core/ansi.js';
import { configExists, loadConfig } from '../core/config.js';
import { resolveCommandProjectRoot } from '../core/paths.js';
import { resolveLanguage, t } from '../i18n/index.js';

export interface ToolsCommandOptions {
  json?: boolean;
  lang?: string;
  cwd?: string;
}

export function getToolEnforcementTier(tool: ToolAdapterDefinition): ToolEnforcementTier {
  return tool.pluginStyle === 'claude' || tool.pluginStyle === 'antigravity'
    ? 'L2-native-hooks'
    : 'L0-soft-rules';
}

export function runToolsCommand(options: ToolsCommandOptions): void {
  const projectRoot = resolveCommandProjectRoot(options.cwd);
  const hasCfg = configExists(projectRoot);
  const config = loadConfig(projectRoot);
  const lang = resolveLanguage(config.language, options.lang);
  const detected = new Set(detectToolsInWorkspace(projectRoot));
  const configured = new Set(hasCfg ? config.tools : []);

  if (options.json) {
    const data = TOOL_ADAPTERS.map((tool) => ({
      ...tool,
      experimental: tool.maturity !== 'verified',
      enforcementTier: getToolEnforcementTier(tool),
      detected: detected.has(tool.id),
      configured: configured.has(tool.id)
    }));
    console.log(
      JSON.stringify(
        {
          enforcementTiers: {
            'L0-soft-rules': 'Static rules/skills/commands relying on agent adherence + CLI gates',
            'L1-git-hooks': 'Opt-in cross-host Git pre-commit guard via `specrule git-guard install` (blocks .probes/ & conflicting dirs)',
            'L2-native-hooks': 'Native host SessionStart + PreToolUse lifecycle hooks (claude, antigravity)'
          },
          tools: data
        },
        null,
        2
      )
    );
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
      const enforcementTier = getToolEnforcementTier(tool);
      const enforceTag =
        enforcementTier === 'L2-native-hooks'
          ? ansi.green(lang === 'zh-CN' ? 'L2 原生拦截' : 'L2 native hooks')
          : ansi.dim(lang === 'zh-CN' ? 'L0 软规则' : 'L0 soft rules');
      const tags: string[] = [maturityTag, enforceTag];
      if (configured.has(tool.id)) tags.push(ansi.cyan(t(lang, 'configuredTag')));
      if (detected.has(tool.id)) tags.push(ansi.yellow(t(lang, 'detectedTag')));
      const tagStr = ` [${tags.join(', ')}]`;
      const desc = lang === 'zh-CN' ? tool.descriptionZh : tool.description;
      console.log(`  - ${ansi.bold(tool.id.padEnd(12))} ${desc}${tagStr}`);
    }
    console.log('');
  }

  console.log(
    ansi.dim(
      lang === 'zh-CN'
        ? '约束分级说明：L2 原生拦截 = SessionStart/PreToolUse 宿主钩子（claude/antigravity）；L1 跨宿主 Git 守卫 = 可选 `specrule git-guard install`；L0 软规则 = 静态规则+技能模板配合后台 CLI 门禁。\n'
        : 'Enforcement tiers: L2 native hooks = host SessionStart/PreToolUse interception (claude/antigravity); L1 cross-host Git guard = opt-in `specrule git-guard install`; L0 soft rules = static rules/skills + CLI gates.\n'
    )
  );
}
