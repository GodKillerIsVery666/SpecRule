import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import type { McpToolDefinition } from './tools.js';

export class McpProtocolError extends Error {
  readonly rpcCode: number;
  readonly stableCode?: string;

  constructor(rpcCode: number, message: string, stableCode?: string) {
    super(message);
    this.name = 'McpProtocolError';
    this.rpcCode = rpcCode;
    this.stableCode = stableCode;
  }
}

const FORBIDDEN_ARG_KEYS = new Set([
  'trust',
  'allownored',
  'allow_no_red',
  'overridetier',
  'override_tier',
  'adjudicateprobe',
  'adjudicate_probe',
  'probenote',
  'probe_note',
  'allowdegraded',
  'allow_degraded',
  'deferapproved',
  'defer_approved',
  'force',
  'fix',
  'test',
  'lint',
  'build',
  'cmd',
  'command',
  'out',
  'temp',
  'extraargs',
  'extra_args',
  'flags',
  'args',
  'noverify',
  'no_verify',
  'skipspecs',
  'skip_specs',
  'root',
  'projectroot',
  'project_root',
  'yes',
  'y'
]);

const FORBIDDEN_ENV_KEYS_UPPER = new Set([
  'NODE_OPTIONS',
  'NODE_PATH',
  'SPECRULE_HUMAN_APPROVAL',
  'SPECRULE_MCP_MAX_FRAME'
]);

const IDENT_SCALAR_KEYS = new Set(['id', 'changeId', 'capability', 'target', 'mode']);

const EMBEDDED_PRIVILEGE_FLAG_RE =
  /(?:^|\s)--(?:trust|allow-no-red|override-tier|adjudicate-probe|allow-degraded|defer-approved|force|fix|no-verify|skip-specs|test|lint|build|cmd|out)\b/i;

function normalizeKey(key: string): string {
  return key.toLowerCase().replace(/[-\s]/g, '');
}

export function isSamePathOs(a: string, b: string): boolean {
  const na = path.resolve(a);
  const nb = path.resolve(b);
  return process.platform === 'win32' || process.platform === 'darwin'
    ? na.toLowerCase() === nb.toLowerCase()
    : na === nb;
}

export function isPathInsideOrEqual(targetReal: string, rootReal: string): boolean {
  const normRoot = path.resolve(rootReal);
  const normTarget = path.resolve(targetReal);
  const cmpRoot =
    process.platform === 'win32' || process.platform === 'darwin' ? normRoot.toLowerCase() : normRoot;
  const cmpTarget =
    process.platform === 'win32' || process.platform === 'darwin'
      ? normTarget.toLowerCase()
      : normTarget;
  return (
    cmpTarget === cmpRoot ||
    cmpTarget.startsWith(cmpRoot.endsWith(path.sep) ? cmpRoot : cmpRoot + path.sep)
  );
}

/**
 * Validates raw MCP tool arguments against:
 * 1) Forbidden privilege-waiver / command-injection field blocklist (`E_FLAG_FORBIDDEN`);
 * 2) Strict schema key allowlist (`additionalProperties: false`) & required fields;
 * 3) Strict runtime type / enum / integer range validation (blocks e.g. `strict: "false"` or `touch: "src/**"`);
 * 4) Identifier scalar hygiene (forbids leading `-`, `..`, `/`, `\`, NUL/control bytes, or injected CLI flags).
 */
export function validateToolArguments(
  def: McpToolDefinition,
  rawArgs: unknown
): Record<string, unknown> {
  if (rawArgs === undefined || rawArgs === null) {
    if (def.inputSchema.required && def.inputSchema.required.length > 0) {
      throw new McpProtocolError(
        -32602,
        `E_INVALID_ARGS: Missing required parameter(s) for "${def.name}": ${def.inputSchema.required.join(', ')}.`,
        'E_INVALID_ARGS'
      );
    }
    return {};
  }
  if (typeof rawArgs !== 'object' || Array.isArray(rawArgs)) {
    throw new McpProtocolError(-32602, `E_INVALID_ARGS: Invalid arguments object for "${def.name}".`, 'E_INVALID_ARGS');
  }

  const args = rawArgs as Record<string, unknown>;
  for (const [k, v] of Object.entries(args)) {
    const norm = normalizeKey(k);
    if (FORBIDDEN_ARG_KEYS.has(norm) || !def.allowedKeys.has(k)) {
      throw new McpProtocolError(
        -32602,
        `E_FLAG_FORBIDDEN: Parameter "${k}" is prohibited or unsupported on MCP tool "${def.name}".`,
        'E_FLAG_FORBIDDEN'
      );
    }
    const propSchema = def.inputSchema.properties[k];
    if (!propSchema) {
      throw new McpProtocolError(
        -32602,
        `E_FLAG_FORBIDDEN: Parameter "${k}" is unsupported on MCP tool "${def.name}".`,
        'E_FLAG_FORBIDDEN'
      );
    }

    const expectedType = propSchema.type;
    if (expectedType === 'boolean') {
      if (typeof v !== 'boolean') {
        throw new McpProtocolError(
          -32602,
          `E_INVALID_ARGS: Parameter "${k}" on "${def.name}" must be a boolean.`,
          'E_INVALID_ARGS'
        );
      }
    } else if (expectedType === 'integer') {
      if (typeof v !== 'number' || !Number.isSafeInteger(v)) {
        throw new McpProtocolError(
          -32602,
          `E_INVALID_ARGS: Parameter "${k}" on "${def.name}" must be an integer.`,
          'E_INVALID_ARGS'
        );
      }
      if (typeof propSchema.minimum === 'number' && v < propSchema.minimum) {
        throw new McpProtocolError(
          -32602,
          `E_INVALID_ARGS: Parameter "${k}" on "${def.name}" must be >= ${propSchema.minimum}.`,
          'E_INVALID_ARGS'
        );
      }
      if (typeof propSchema.maximum === 'number' && v > propSchema.maximum) {
        throw new McpProtocolError(
          -32602,
          `E_INVALID_ARGS: Parameter "${k}" on "${def.name}" must be <= ${propSchema.maximum}.`,
          'E_INVALID_ARGS'
        );
      }
    } else if (expectedType === 'string') {
      if (typeof v !== 'string') {
        throw new McpProtocolError(
          -32602,
          `E_INVALID_ARGS: Parameter "${k}" on "${def.name}" must be a string.`,
          'E_INVALID_ARGS'
        );
      }
      if (Array.isArray(propSchema.enum) && !propSchema.enum.includes(v)) {
        throw new McpProtocolError(
          -32602,
          `E_INVALID_ARGS: Parameter "${k}" on "${def.name}" must be one of: ${propSchema.enum.join(', ')}.`,
          'E_INVALID_ARGS'
        );
      }
      if (v.includes('\0') || (/[\r\n]/.test(v) && IDENT_SCALAR_KEYS.has(k))) {
        throw new McpProtocolError(
          -32602,
          `E_FLAG_FORBIDDEN: Parameter "${k}" contains disallowed control characters.`,
          'E_FLAG_FORBIDDEN'
        );
      }
      if (IDENT_SCALAR_KEYS.has(k)) {
        const trimmed = v.trim();
        if (trimmed.startsWith('-')) {
          throw new McpProtocolError(
            -32602,
            `E_FLAG_FORBIDDEN: Parameter "${k}" must not start with "-" (CLI flag injection blocked).`,
            'E_FLAG_FORBIDDEN'
          );
        }
        if (trimmed.includes('..') || trimmed.includes('/') || trimmed.includes('\\')) {
          throw new McpProtocolError(
            -32602,
            `E_FLAG_FORBIDDEN: Identifier "${k}" must not contain path traversal or separator characters.`,
            'E_FLAG_FORBIDDEN'
          );
        }
      }
      if (k !== 'notes' && k !== 'title' && k !== 'query' && EMBEDDED_PRIVILEGE_FLAG_RE.test(v)) {
        throw new McpProtocolError(
          -32602,
          `E_FLAG_FORBIDDEN: Parameter "${k}" contains forbidden privilege flag syntax.`,
          'E_FLAG_FORBIDDEN'
        );
      }
    } else if (expectedType === 'array') {
      if (!Array.isArray(v)) {
        throw new McpProtocolError(
          -32602,
          `E_INVALID_ARGS: Parameter "${k}" on "${def.name}" must be an array of strings.`,
          'E_INVALID_ARGS'
        );
      }
      for (const item of v) {
        if (typeof item !== 'string' || item.includes('\0')) {
          throw new McpProtocolError(
            -32602,
            `E_INVALID_ARGS: Invalid array element in parameter "${k}" for "${def.name}".`,
            'E_INVALID_ARGS'
          );
        }
        if (item.trim().startsWith('-') && (k === 'files' || k === 'touch')) {
          throw new McpProtocolError(
            -32602,
            `E_FLAG_FORBIDDEN: Array element in "${k}" must not start with "-".`,
            'E_FLAG_FORBIDDEN'
          );
        }
      }
    }
  }

  for (const reqKey of def.inputSchema.required ?? []) {
    const val = args[reqKey];
    if (val === undefined || val === null || (typeof val === 'string' && !val.trim())) {
      throw new McpProtocolError(
        -32602,
        `E_INVALID_ARGS: Missing required parameter "${reqKey}" for "${def.name}".`,
        'E_INVALID_ARGS'
      );
    }
  }
  return args;
}

export function listRegisteredGitWorktreeRealPaths(rootReal: string): string[] {
  try {
    const out = execFileSync('git', ['worktree', 'list', '--porcelain'], {
      cwd: rootReal,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      windowsHide: true
    });
    const paths: string[] = [];
    for (const line of out.split(/\r?\n/)) {
      if (!line.startsWith('worktree ')) continue;
      const raw = line.slice('worktree '.length).trim();
      if (!raw) continue;
      try {
        const lst = fs.lstatSync(raw);
        if (lst.isSymbolicLink() || !lst.isDirectory()) continue;
        paths.push(fs.realpathSync.native(raw));
      } catch {
        // Skip unreachable worktree
      }
    }
    return paths;
  } catch {
    return [];
  }
}

/**
 * Fail-closed upward segment verifier: climbs from `candidateAbs` to `baseReal` checking
 * `lstatSync(cur).isSymbolicLink()` on EVERY component (handles Windows 8.3 short paths,
 * macOS case-insensitive APFS, and alias symlinks without EVER failing open!).
 */
function hasSymlinkBetweenCandidateAndBase(candidateAbs: string, baseReal: string): boolean {
  let cur = path.resolve(candidateAbs);
  for (let depth = 0; depth < 64; depth++) {
    let lst: fs.Stats;
    try {
      lst = fs.lstatSync(cur);
    } catch {
      return true;
    }
    if (lst.isSymbolicLink()) return true;
    let curReal: string;
    try {
      curReal = fs.realpathSync.native(cur);
    } catch {
      return true;
    }
    if (isSamePathOs(curReal, baseReal)) return false;
    const parent = path.dirname(cur);
    if (parent === cur) return true;
    cur = parent;
  }
  return true;
}

export interface AuthorizedCwdResolution {
  effectiveCwd: string;
  anchorBaseReal: string;
}

/**
 * Anchors every MCP tool call's `cwd` strictly inside the server's startup `rootReal`
 * OR inside a live Git-registered sibling worktree of `rootReal`, returning BOTH the
 * canonical `effectiveCwd` and its enclosing `anchorBaseReal` so upward root discovery
 * can NEVER escape above `anchorBaseReal`.
 */
export function resolveAuthorizedCwd(rootReal: string, requestedCwd?: string): AuthorizedCwdResolution {
  if (!requestedCwd || !requestedCwd.trim()) {
    return { effectiveCwd: rootReal, anchorBaseReal: rootReal };
  }
  const trimmed = requestedCwd.trim();
  if (trimmed.includes('\0') || /[\r\n]/.test(trimmed)) {
    throw new McpProtocolError(-32602, 'E_CWD_ESCALATE: Invalid control characters in cwd.', 'E_CWD_ESCALATE');
  }

  const candidateAbs = path.isAbsolute(trimmed)
    ? path.resolve(trimmed)
    : path.resolve(rootReal, trimmed);

  let candidateReal: string;
  try {
    const lst = fs.lstatSync(candidateAbs);
    if (lst.isSymbolicLink()) {
      throw new McpProtocolError(
        -32602,
        'E_CWD_ESCALATE: Requested cwd must not be a symlink or junction.',
        'E_CWD_ESCALATE'
      );
    }
    if (!lst.isDirectory()) {
      throw new McpProtocolError(
        -32602,
        'E_CWD_ESCALATE: Requested cwd must be an existing directory.',
        'E_CWD_ESCALATE'
      );
    }
    candidateReal = fs.realpathSync.native(candidateAbs);
  } catch (err) {
    if (err instanceof McpProtocolError) throw err;
    throw new McpProtocolError(
      -32602,
      'E_CWD_ESCALATE: Requested cwd does not exist or cannot be resolved safely.',
      'E_CWD_ESCALATE'
    );
  }

  if (
    isPathInsideOrEqual(candidateReal, rootReal) &&
    !hasSymlinkBetweenCandidateAndBase(candidateAbs, rootReal)
  ) {
    return { effectiveCwd: candidateReal, anchorBaseReal: rootReal };
  }

  const registeredWorktrees = listRegisteredGitWorktreeRealPaths(rootReal);
  for (const wtReal of registeredWorktrees) {
    // Skip any enclosing worktree that already contains rootReal (prevents `--root subdir` escaping to parent repo via `cwd: "../.."`)
    if (isPathInsideOrEqual(rootReal, wtReal)) continue;
    if (
      isPathInsideOrEqual(candidateReal, wtReal) &&
      !hasSymlinkBetweenCandidateAndBase(candidateAbs, wtReal)
    ) {
      return { effectiveCwd: candidateReal, anchorBaseReal: wtReal };
    }
  }

  throw new McpProtocolError(
    -32602,
    'E_CWD_ESCALATE: Requested cwd is outside authorized projectRoot and registered Git worktrees.',
    'E_CWD_ESCALATE'
  );
}

/**
 * Produces a sanitized environment for isolated MCP child CLI executions:
 * strips `NODE_OPTIONS`, `NODE_PATH`, `SPECRULE_HUMAN_APPROVAL`, and `SPECRULE_MCP_MAX_FRAME`
 * case-insensitively (closes Windows mixed-case env bypass).
 */
export function buildSanitizedChildEnv(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const [k, v] of Object.entries(process.env)) {
    if (FORBIDDEN_ENV_KEYS_UPPER.has(k.toUpperCase())) continue;
    env[k] = v;
  }
  env.NO_COLOR = '1';
  env.FORCE_COLOR = '0';
  return env;
}

const ABS_HOST_PATH_RE =
  /(?:file:\/\/\/[^\s"'`<>|)\]]+|\\\\\?\\[A-Za-z]:\\[^\s"'`<>|)\]]+|\\\\[^\\\s"'`<>|)\]]+\\[^\s"'`<>|)\]]+|[A-Za-z]:[\\/][^\s"'`<>|)\]]+|(?:\/(?:Users|home|tmp|var|private|etc|opt|root|mnt|srv|workspace)\/[^\s"'`<>|)\]]+))/g;

const ANSI_OSC_CTRL_RE =
  /\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b\[[0-9;?]*[ -/]*[@-~]|\x9b[0-9;?]*[ -/]*[@-~]|[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f]/g;

const SECRET_TOKEN_RE =
  /\b(?:Bearer\s+[A-Za-z0-9._~+/-]{12,}=*|(?:(?:sk|pk|ghp|gho|ghu|ghs|ghr|npm|xoxb|xoxp)[_-][A-Za-z0-9_-]{12,}|AKIA[0-9A-Z]{16})\b)/g;

export function scrubCommandOutputForMcp(raw: string): string {
  return raw
    .replace(ANSI_OSC_CTRL_RE, '')
    .replace(ABS_HOST_PATH_RE, '<path>')
    .replace(SECRET_TOKEN_RE, '<redacted>')
    .replace(/^[ \t]+at\s+.*$/gm, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function sanitizeErrorText(raw: string): string {
  return raw
    .replace(ANSI_OSC_CTRL_RE, '')
    .replace(/(?:^|\r?\n)[ \t]+at\s+[\s\S]*$/m, '')
    .replace(ABS_HOST_PATH_RE, '<path>')
    .replace(SECRET_TOKEN_RE, '<redacted>')
    .trim()
    .slice(0, 2048);
}

export function sanitizeStructuredValue(value: unknown, depth = 0): unknown {
  if (depth > 8) return '[truncated]';
  if (typeof value === 'string') return sanitizeErrorText(value);
  if (Array.isArray(value)) return value.map((item) => sanitizeStructuredValue(item, depth + 1));
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (k === 'stack') continue;
      out[k] = sanitizeStructuredValue(v, depth + 1);
    }
    return out;
  }
  return value;
}
