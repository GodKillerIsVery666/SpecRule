import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ansi } from '../core/ansi.js';
import { configExists, loadConfig } from '../core/config.js';
import { SpecRuleError } from '../core/errors.js';
import { startMcpStdioServer } from '../core/mcp/server.js';
import { resolveCommandProjectRoot } from '../core/paths.js';
import { resolveLanguage, t } from '../i18n/index.js';

export interface McpCommandOptions {
  root?: string;
  readOnly?: boolean;
  printConfig?: string | boolean;
  lang?: string;
  cwd?: string;
}

const VALID_PRINT_TARGETS = new Set([
  'cursor',
  'claude',
  'codex',
  'trae',
  'windsurf',
  'copilot',
  'qoder',
  'generic'
]);

const PASTE_HINTS: Record<string, string> = {
  cursor: 'Paste under "mcpServers" in .cursor/mcp.json (or ~/.cursor/mcp.json).',
  claude: 'Run the command above in your repository root (or add to .mcp.json).',
  codex: 'Paste into ~/.codex/config.toml (or .codex/config.toml).',
  trae: 'Paste under "mcpServers" in Trae MCP configuration.',
  windsurf: 'Paste under "mcpServers" in ~/.codeium/windsurf/mcp_config.json.',
  copilot: 'Paste under "servers" in .vscode/mcp.json (or GitHub Copilot MCP settings).',
  qoder: 'Paste under "mcpServers" in Qoder MCP configuration.',
  generic: 'Paste into your MCP client stdio server configuration.'
};

function resolveCliBinAbsolute(): string {
  const here = path.dirname(fileURLToPath(import.meta.url));
  return path.resolve(here, '..', '..', 'bin', 'specrule.js');
}

function normalizeClaudePathArg(raw: string, platform: NodeJS.Platform): string {
  if (platform !== 'win32') return raw;
  if (raw.startsWith('\\\\?\\UNC\\')) {
    return `//${raw.slice('\\\\?\\UNC\\'.length).replace(/\\/g, '/')}`;
  }
  if (raw.startsWith('\\\\?\\')) {
    return raw.slice('\\\\?\\'.length).replace(/\\/g, '/');
  }
  return raw.replace(/\\/g, '/');
}

export function renderHostConfigSnippet(
  target: string,
  nodePath: string,
  cliBin: string,
  projectRoot: string,
  readOnly: boolean,
  platform: NodeJS.Platform = process.platform
): string {
  const baseArgs = [cliBin, 'mcp', '--root', projectRoot, ...(readOnly ? ['--read-only'] : [])];
  const roHint = readOnly
    ? '# Currently configured with --read-only (5 read-only tools only).'
    : '# Optional: append "--read-only" to args to expose ONLY the 5 read-only tools.';

  if (target === 'codex') {
    const quotedArgs = baseArgs.map((a) => JSON.stringify(a)).join(', ');
    return [
      '[mcp_servers.specrule]',
      `command = ${JSON.stringify(nodePath)}`,
      `args = [${quotedArgs}]`,
      roHint,
      `# ${PASTE_HINTS.codex}`
    ].join('\n');
  }

  if (target === 'claude') {
    const normNode = normalizeClaudePathArg(nodePath, platform);
    const claudeArgs = [
      normalizeClaudePathArg(cliBin, platform),
      'mcp',
      '--root',
      normalizeClaudePathArg(projectRoot, platform),
      ...(readOnly ? ['--read-only'] : [])
    ];
    const q = (s: string) =>
      `"${s.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\$/g, '\\$').replace(/`/g, '\\`')}"`;
    const cmd = `claude mcp add specrule -- ${q(normNode)} ${claudeArgs.map(q).join(' ')}`;
    const hasWinMeta = platform === 'win32' && [normNode, ...claudeArgs].some((a) => /[$%`]/.test(a));
    const winMetaHint = hasWinMeta
      ? '# Note: path contains $, %, or `; on Windows PowerShell/cmd prefer JSON .mcp.json or single-quote literal paths.'
      : null;
    return [cmd, ...(winMetaHint ? [winMetaHint] : []), roHint, `# ${PASTE_HINTS.claude}`].join('\n');
  }

  if (target === 'copilot') {
    const json = JSON.stringify(
      {
        servers: {
          specrule: {
            type: 'stdio',
            command: nodePath,
            args: baseArgs
          }
        }
      },
      null,
      2
    );
    return [json, '', roHint, `# ${PASTE_HINTS.copilot}`].join('\n');
  }

  const json = JSON.stringify(
    {
      mcpServers: {
        specrule: {
          command: nodePath,
          args: baseArgs
        }
      }
    },
    null,
    2
  );
  return [json, '', roHint, `# ${PASTE_HINTS[target] ?? PASTE_HINTS.generic}`].join('\n');
}

export async function runMcpCommand(options: McpCommandOptions = {}): Promise<void> {
  const rawRoot = options.root?.trim() || options.cwd?.trim();
  const projectRoot = resolveCommandProjectRoot(rawRoot);
  try {
    if (!fs.statSync(projectRoot).isDirectory()) {
      throw new SpecRuleError('INVALID_ARGUMENT', 'MCP --root must point to an existing directory.');
    }
  } catch (err) {
    if (err instanceof SpecRuleError) throw err;
    throw new SpecRuleError('INVALID_ARGUMENT', 'MCP --root directory does not exist.');
  }
  const config = loadConfig(projectRoot);
  const lang = resolveLanguage(config.language, options.lang);

  if (options.printConfig !== undefined && options.printConfig !== false) {
    const target =
      typeof options.printConfig === 'string' && options.printConfig.trim()
        ? options.printConfig.trim().toLowerCase()
        : 'generic';
    if (!VALID_PRINT_TARGETS.has(target)) {
      throw new SpecRuleError(
        'INVALID_ARGUMENT',
        `Unknown --print-config target "${target}". Expected one of: ${Array.from(VALID_PRINT_TARGETS).join(', ')}.`
      );
    }
    if (!configExists(projectRoot)) {
      console.error(ansi.red(t(lang, 'notInitialized')));
      process.exitCode = 1;
      return;
    }
    const realRoot = fs.realpathSync.native(path.resolve(projectRoot));
    const snippet = renderHostConfigSnippet(
      target,
      process.execPath,
      resolveCliBinAbsolute(),
      realRoot,
      Boolean(options.readOnly)
    );
    process.stdout.write(`${snippet}\n`);
    return;
  }

  await startMcpStdioServer({
    projectRoot,
    readOnly: Boolean(options.readOnly)
  });
}
