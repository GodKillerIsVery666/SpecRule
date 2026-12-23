import fs from 'node:fs';
import path from 'node:path';
import type { ToolAdapterDefinition, ToolTier } from '../types.js';

export const TOOL_ADAPTERS: ToolAdapterDefinition[] = [
  // =========================================================================
  // Tier 1 — Flagship Priority ("御三家": Claude Code, Codex, Antigravity)
  // =========================================================================
  {
    id: 'claude',
    name: 'Claude Code',
    nameZh: 'Claude Code',
    tier: 'flagship',
    maturity: 'verified',
    description: 'Anthropic Claude Code (.claude/skills, /sr:* commands, SessionStart + PreToolUse hooks, CLAUDE.md)',
    descriptionZh: 'Anthropic Claude Code（技能、/sr:* 斜杠命令、SessionStart/PreToolUse 钩子与 CLAUDE.md）',
    detectPaths: ['.claude', 'CLAUDE.md', '.claude-plugin'],
    skillsDir: '.claude/skills',
    commandsDir: '.claude/commands/sr',
    commandStyle: 'claude-nested',
    instructionFile: { path: 'CLAUDE.md' },
    pluginStyle: 'claude'
  },
  {
    id: 'codex',
    name: 'OpenAI Codex CLI',
    nameZh: 'OpenAI Codex CLI',
    tier: 'flagship',
    maturity: 'verified',
    description: 'OpenAI Codex CLI (.agents/skills + AGENTS.md)',
    descriptionZh: 'OpenAI Codex CLI（原生 .agents/skills 与 AGENTS.md）',
    detectPaths: ['.codex'],
    skillsDir: null,
    instructionFile: { path: 'AGENTS.md' }
  },
  {
    id: 'antigravity',
    name: 'Antigravity',
    nameZh: 'Antigravity',
    tier: 'flagship',
    maturity: 'verified',
    description: 'Google Antigravity (.agents/skills + native plugin with hooks.json & AGENTS.md)',
    descriptionZh: 'Google Antigravity（.agents/skills + 原生插件清单/hooks.json 与 AGENTS.md）',
    detectPaths: ['.agent', '.agents/plugins'],
    skillsDir: null,
    instructionFile: { path: 'AGENTS.md' },
    pluginStyle: 'antigravity'
  },

  // =========================================================================
  // Tier 2 — Global Mainstream AI Coding Tools
  // =========================================================================
  {
    id: 'opencode',
    name: 'OpenCode',
    nameZh: 'OpenCode',
    tier: 'mainstream',
    maturity: 'community',
    description: 'OpenCode (.opencode/skills, .opencode/commands, AGENTS.md)',
    descriptionZh: 'OpenCode（.opencode/skills、斜杠命令与 AGENTS.md）',
    detectPaths: ['.opencode', 'opencode.json'],
    skillsDir: '.opencode/skills',
    commandsDir: '.opencode/commands',
    commandStyle: 'prefixed-md',
    instructionFile: { path: 'AGENTS.md' }
  },
  {
    id: 'devin',
    name: 'Devin',
    nameZh: 'Devin',
    tier: 'mainstream',
    maturity: 'community',
    description: 'Cognition Devin (.devin/skills + concise <16 KiB AGENTS.md managed block)',
    descriptionZh: 'Cognition Devin（.devin/skills 与精简 <16 KiB 的 AGENTS.md 规则）',
    detectPaths: ['.devin', 'devin.json'],
    skillsDir: '.devin/skills',
    instructionFile: { path: 'AGENTS.md', maxBytesHint: 16384 }
  },
  {
    id: 'copilot',
    name: 'GitHub Copilot',
    nameZh: 'GitHub Copilot',
    tier: 'mainstream',
    maturity: 'community',
    description: 'GitHub Copilot (.github/skills, .github/prompts, copilot-instructions.md)',
    descriptionZh: 'GitHub Copilot（.github/skills、提示词文件与 copilot-instructions.md）',
    detectPaths: ['.github/copilot-instructions.md', '.github/prompts'],
    skillsDir: '.github/skills',
    commandsDir: '.github/prompts',
    commandStyle: 'copilot-prompt',
    instructionFile: { path: '.github/copilot-instructions.md' }
  },
  {
    id: 'cursor',
    name: 'Cursor',
    nameZh: 'Cursor',
    tier: 'mainstream',
    maturity: 'community',
    description: 'Cursor IDE (.cursor/skills, .cursor/commands, .cursor/rules/specrule.mdc)',
    descriptionZh: 'Cursor IDE（.cursor/skills、斜杠命令与 .cursor/rules/specrule.mdc）',
    detectPaths: ['.cursor', '.cursorrules'],
    skillsDir: '.cursor/skills',
    commandsDir: '.cursor/commands',
    commandStyle: 'prefixed-md',
    ruleFile: { path: '.cursor/rules/specrule.mdc', format: 'cursor-mdc' }
  },
  {
    id: 'windsurf',
    name: 'Windsurf',
    nameZh: 'Windsurf',
    tier: 'mainstream',
    maturity: 'community',
    description: 'Windsurf Cascade (.windsurf/skills, workflows, .windsurf/rules/specrule.md)',
    descriptionZh: 'Windsurf Cascade（.windsurf/skills、workflows 与 .windsurf/rules/specrule.md）',
    detectPaths: ['.windsurf', '.windsurfrules'],
    skillsDir: '.windsurf/skills',
    commandsDir: '.windsurf/workflows',
    commandStyle: 'prefixed-md',
    ruleFile: { path: '.windsurf/rules/specrule.md', format: 'markdown' }
  },
  {
    id: 'gemini',
    name: 'Gemini CLI',
    nameZh: 'Gemini CLI',
    tier: 'mainstream',
    maturity: 'verified',
    description: 'Google Gemini CLI (.gemini/skills + GEMINI.md)',
    descriptionZh: 'Google Gemini CLI（.gemini/skills 与 GEMINI.md）',
    detectPaths: ['.gemini', 'GEMINI.md'],
    skillsDir: '.gemini/skills',
    instructionFile: { path: 'GEMINI.md' }
  },
  {
    id: 'cline',
    name: 'Cline',
    nameZh: 'Cline',
    tier: 'mainstream',
    maturity: 'community',
    description: 'Cline (.agents/skills + .clinerules/specrule.md)',
    descriptionZh: 'Cline（.agents/skills 与 .clinerules/specrule.md）',
    detectPaths: ['.clinerules'],
    skillsDir: null,
    ruleFile: { path: '.clinerules/specrule.md', format: 'markdown' }
  },
  {
    id: 'roo',
    name: 'Roo Code',
    nameZh: 'Roo Code',
    tier: 'mainstream',
    maturity: 'community',
    description: 'Roo Code (.roo/skills + .roo/rules/specrule.md)',
    descriptionZh: 'Roo Code（.roo/skills 与 .roo/rules/specrule.md）',
    detectPaths: ['.roo', '.roorules'],
    skillsDir: '.roo/skills',
    ruleFile: { path: '.roo/rules/specrule.md', format: 'markdown' }
  },
  {
    id: 'amp',
    name: 'Amp',
    nameZh: 'Amp (Sourcegraph)',
    tier: 'mainstream',
    maturity: 'community',
    description: 'Sourcegraph Amp (.agents/skills + AGENTS.md)',
    descriptionZh: 'Sourcegraph Amp（.agents/skills 与 AGENTS.md）',
    detectPaths: ['.amp'],
    skillsDir: null,
    instructionFile: { path: 'AGENTS.md' }
  },
  {
    id: 'pi',
    name: 'Pi Coding Agent',
    nameZh: 'Pi Coding Agent',
    tier: 'mainstream',
    maturity: 'community',
    description: 'Pi minimalist terminal coding agent (.pi/skills + AGENTS.md)',
    descriptionZh: 'Pi 极简终端编程代理（.pi/skills 与 AGENTS.md）',
    detectPaths: ['.pi'],
    skillsDir: '.pi/skills',
    instructionFile: { path: 'AGENTS.md' }
  },

  // =========================================================================
  // Tier 3 — ZCode & Chinese AI Coding Agents (国产智能体全覆盖)
  // =========================================================================
  {
    id: 'dsh',
    name: 'DeepSeek Harness (DSH)',
    nameZh: 'DeepSeek Harness（DSH）',
    tier: 'china',
    maturity: 'community',
    description: 'DeepSeek Harness (.dsh/skills + AGENTS.md)',
    descriptionZh: '深度求索 DeepSeek Harness（.dsh/skills 与 AGENTS.md）',
    detectPaths: ['.dsh'],
    skillsDir: '.dsh/skills',
    instructionFile: { path: 'AGENTS.md' }
  },
  {
    id: 'zcode',
    name: 'ZCode (Z.ai)',
    nameZh: 'ZCode（智谱 Z.ai）',
    tier: 'china',
    maturity: 'community',
    description: 'ZCode Agentic IDE (.zcode/skills + AGENTS.md)',
    descriptionZh: 'ZCode 智能开发环境（.zcode/skills 与 AGENTS.md）',
    detectPaths: ['.zcode'],
    skillsDir: '.zcode/skills',
    instructionFile: { path: 'AGENTS.md' }
  },
  {
    id: 'trae',
    name: 'Trae',
    nameZh: 'Trae（字节跳动）',
    tier: 'china',
    maturity: 'verified',
    description: 'ByteDance Trae (.trae/skills, .trae/commands, .trae/rules/specrule.md)',
    descriptionZh: '字节跳动 Trae（.trae/skills、斜杠命令与 .trae/rules/specrule.md）',
    detectPaths: ['.trae'],
    skillsDir: '.trae/skills',
    commandsDir: '.trae/commands',
    commandStyle: 'prefixed-md',
    ruleFile: { path: '.trae/rules/specrule.md', format: 'markdown' }
  },
  {
    id: 'qoder',
    name: 'Qoder',
    nameZh: 'Qoder（阿里）',
    tier: 'china',
    maturity: 'community',
    description: 'Alibaba Qoder (.qoder/skills, .qoder/commands, .qoder/rules/specrule.md)',
    descriptionZh: '阿里 Qoder（.qoder/skills、斜杠命令与 .qoder/rules/specrule.md）',
    detectPaths: ['.qoder'],
    skillsDir: '.qoder/skills',
    commandsDir: '.qoder/commands',
    commandStyle: 'prefixed-md',
    ruleFile: { path: '.qoder/rules/specrule.md', format: 'markdown' }
  },
  {
    id: 'codebuddy',
    name: 'CodeBuddy',
    nameZh: 'CodeBuddy（腾讯）',
    tier: 'china',
    maturity: 'community',
    description: 'Tencent CodeBuddy (.codebuddy/skills + .codebuddy/rules/specrule.md)',
    descriptionZh: '腾讯 CodeBuddy（.codebuddy/skills 与 .codebuddy/rules/specrule.md）',
    detectPaths: ['.codebuddy'],
    skillsDir: '.codebuddy/skills',
    ruleFile: { path: '.codebuddy/rules/specrule.md', format: 'markdown' }
  },
  {
    id: 'qwen',
    name: 'Qwen Code',
    nameZh: 'Qwen Code（通义千问）',
    tier: 'china',
    maturity: 'community',
    description: 'Alibaba Qwen Code (.qwen/skills + AGENTS.md)',
    descriptionZh: '通义千问 Qwen Code（.qwen/skills 与 AGENTS.md）',
    detectPaths: ['.qwen'],
    skillsDir: '.qwen/skills',
    instructionFile: { path: 'AGENTS.md' }
  },
  {
    id: 'kimi',
    name: 'Kimi Code CLI',
    nameZh: 'Kimi Code CLI（月之暗面）',
    tier: 'china',
    maturity: 'community',
    description: 'Moonshot Kimi Code CLI (.kimi/skills + AGENTS.md)',
    descriptionZh: '月之暗面 Kimi Code CLI（.kimi/skills 与 AGENTS.md）',
    detectPaths: ['.kimi'],
    skillsDir: '.kimi/skills',
    instructionFile: { path: 'AGENTS.md' }
  },
  {
    id: 'lingma',
    name: 'Tongyi Lingma',
    nameZh: '通义灵码（Lingma）',
    tier: 'china',
    maturity: 'community',
    description: 'Alibaba Tongyi Lingma (.lingma/rules/specrule.md + .agents/skills)',
    descriptionZh: '阿里云通义灵码（.lingma/rules/specrule.md 与 .agents/skills）',
    detectPaths: ['.lingma'],
    skillsDir: null,
    ruleFile: { path: '.lingma/rules/specrule.md', format: 'markdown' }
  },
  {
    id: 'comate',
    name: 'Baidu Comate',
    nameZh: '百度文心快码（Comate）',
    tier: 'china',
    maturity: 'community',
    description: 'Baidu Comate (.comate/rules/specrule.md + .agents/skills)',
    descriptionZh: '百度文心快码（.comate/rules/specrule.md 与 .agents/skills）',
    detectPaths: ['.comate'],
    skillsDir: null,
    ruleFile: { path: '.comate/rules/specrule.md', format: 'markdown' }
  },
  {
    id: 'iflow',
    name: 'iFlow CLI',
    nameZh: 'iFlow CLI（心流）',
    tier: 'china',
    maturity: 'community',
    description: 'iFlow CLI (.iflow/skills + .iflow/commands + AGENTS.md)',
    descriptionZh: '心流 iFlow CLI（.iflow/skills、命令与 AGENTS.md）',
    detectPaths: ['.iflow'],
    skillsDir: '.iflow/skills',
    commandsDir: '.iflow/commands',
    commandStyle: 'prefixed-md',
    instructionFile: { path: 'AGENTS.md' }
  },

  // =========================================================================
  // Universal Open Standard
  // =========================================================================
  {
    id: 'universal',
    name: 'Universal (AGENTS.md + .agents/skills)',
    nameZh: '通用开放标准（AGENTS.md + .agents/skills）',
    tier: 'universal',
    maturity: 'verified',
    description: 'Open Agent Skills standard compatible with any AGENTS.md / .agents/skills client',
    descriptionZh: '开放 Agent Skills 标准，兼容所有支持 AGENTS.md 与 .agents/skills 的客户端',
    detectPaths: ['AGENTS.md', '.agents/skills'],
    skillsDir: null,
    instructionFile: { path: 'AGENTS.md' }
  }
];

const TOOL_ALIASES: Record<string, string> = {
  'claude-code': 'claude',
  claudecode: 'claude',
  agy: 'antigravity',
  'openai-codex': 'codex',
  'github-copilot': 'copilot',
  'gemini-cli': 'gemini',
  'roo-code': 'roo',
  'z.ai': 'zcode',
  'deepseek-harness': 'dsh',
  'deepseek-dsh': 'dsh',
  'pi-coding-agent': 'pi',
  'pi-agent': 'pi',
  'qwen-code': 'qwen',
  'kimi-cli': 'kimi',
  'kimi-code': 'kimi',
  'tongyi-lingma': 'lingma',
  'baidu-comate': 'comate',
  agents: 'universal'
};

export function getToolById(rawId: string): ToolAdapterDefinition | undefined {
  const normalized = rawId.trim().toLowerCase();
  const canonical = TOOL_ALIASES[normalized] ?? normalized;
  return TOOL_ADAPTERS.find((t) => t.id === canonical);
}

export function getToolsByTier(tier: ToolTier): ToolAdapterDefinition[] {
  return TOOL_ADAPTERS.filter((t) => t.tier === tier);
}

export function resolveToolAdapters(rawTokens: string[]): ToolAdapterDefinition[] {
  return resolveToolSelection(rawTokens).tools;
}

export function resolveToolSelection(rawTokens: string[]): {
  tools: ToolAdapterDefinition[];
  unknown: string[];
} {
  const selectedIds = new Set<string>();
  const unknown: string[] = [];

  for (const raw of rawTokens) {
    const token = raw.trim().toLowerCase();
    if (!token) continue;

    if (token === 'all') {
      for (const tool of TOOL_ADAPTERS) selectedIds.add(tool.id);
      continue;
    }
    if (token === 'flagship' || token === 'tier1') {
      for (const tool of getToolsByTier('flagship')) selectedIds.add(tool.id);
      continue;
    }
    if (token === 'mainstream' || token === 'tier2') {
      for (const tool of getToolsByTier('mainstream')) selectedIds.add(tool.id);
      continue;
    }
    if (token === 'china' || token === 'cn' || token === 'tier3') {
      for (const tool of getToolsByTier('china')) selectedIds.add(tool.id);
      continue;
    }

    const found = getToolById(token);
    if (found) {
      selectedIds.add(found.id);
    } else {
      unknown.push(raw);
    }
  }

  const tools = TOOL_ADAPTERS.filter((t) => selectedIds.has(t.id));
  return { tools, unknown };
}

export function detectToolsInWorkspace(projectRoot: string): string[] {
  const detected: string[] = [];
  for (const tool of TOOL_ADAPTERS) {
    if (tool.id === 'universal') continue;
    const hit = tool.detectPaths.some((relPath) =>
      fs.existsSync(path.join(projectRoot, relPath))
    );
    if (hit) {
      detected.push(tool.id);
    }
  }
  return detected;
}

const RUNTIME_ENV_SIGNATURES: Array<{ toolId: string; envKeys: string[] }> = [
  { toolId: 'claude', envKeys: ['CLAUDECODE', 'CLAUDE_CODE_ENTRYPOINT', 'CLAUDE_CODE_SESSION_ID'] },
  { toolId: 'codex', envKeys: ['CODEX_SANDBOX', 'CODEX_CI', 'CODEX_THREAD_ID', 'OPENAI_CODEX'] },
  {
    toolId: 'antigravity',
    envKeys: ['ANTIGRAVITY_AGENT', 'ANTIGRAVITY_CLI_ALIAS', 'ANTIGRAVITY_CONVERSATION_ID']
  },
  { toolId: 'cursor', envKeys: ['CURSOR_AGENT', 'CURSOR_TRACE_ID'] },
  { toolId: 'windsurf', envKeys: ['WINDSURF_SESSION', 'WINDSURF_AGENT'] },
  { toolId: 'opencode', envKeys: ['OPENCODE', 'OPENCODE_SESSION'] },
  { toolId: 'gemini', envKeys: ['GEMINI_CLI'] },
  { toolId: 'dsh', envKeys: ['DSH_SESSION', 'DSH_PROFILE', 'DSH_PLUGIN_ROOT'] },
  { toolId: 'zcode', envKeys: ['ZCODE_PLUGIN_ROOT', 'ZCODE_SESSION_ID', 'ZCODE_WORKSPACE', 'ZCODE_PROJECT_DIR'] },
  { toolId: 'qoder', envKeys: ['QODER_PLUGIN_ROOT', 'QODER_PRODUCT_ID', 'QODER_SESSION_ID', 'QODER_WORKSPACE'] },
  { toolId: 'pi', envKeys: ['PI_CODING_AGENT'] },
  { toolId: 'amp', envKeys: ['AMP_THREAD_ID', 'AMP_CURRENT_THREAD_ID'] },
  { toolId: 'cline', envKeys: ['CLINE_TASK_ID'] },
  { toolId: 'devin', envKeys: ['DEVIN_SESSION_ID'] }
];

export function detectActiveAgentTools(env: NodeJS.ProcessEnv = process.env): string[] {
  const found: string[] = [];
  for (const sig of RUNTIME_ENV_SIGNATURES) {
    if (
      sig.envKeys.some((key) => {
        const val = env[key]?.trim().toLowerCase();
        return Boolean(val) && val !== '0' && val !== 'false';
      })
    ) {
      found.push(sig.toolId);
    }
  }
  return found;
}

export function detectAutoInitTools(
  projectRoot: string,
  env: NodeJS.ProcessEnv = process.env
): {
  tools: string[];
  source: 'runtime+workspace' | 'runtime' | 'workspace' | 'fallback-universal';
} {
  const fromRuntime = detectActiveAgentTools(env);
  const fromWorkspace = detectToolsInWorkspace(projectRoot);
  const merged = new Set([...fromRuntime, ...fromWorkspace]);
  const ordered = TOOL_ADAPTERS.map((t) => t.id).filter((id) => merged.has(id));

  if (ordered.length === 0) {
    return { tools: ['universal'], source: 'fallback-universal' };
  }
  const source =
    fromRuntime.length > 0 && fromWorkspace.length > 0
      ? 'runtime+workspace'
      : fromRuntime.length > 0
        ? 'runtime'
        : 'workspace';
  return { tools: ordered, source };
}
