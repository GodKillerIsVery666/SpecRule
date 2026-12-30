import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { SpecRuleError } from './errors.js';

export const SPECRULE_DIR = 'specrule';
export const CONFIG_FILE = 'config.yaml';
export const PROJECT_DOC_FILE = 'project.md';
export const LOCAL_RULES_FILE = 'local-rules.md';
export const SPECS_DIR = 'specs';
export const CHANGES_DIR = 'changes';
export const ARCHIVE_DIR = 'archive';
export const CHANGE_META_FILE = '.specrule.yaml';
export const UNIVERSAL_SKILLS_DIR = path.join('.agents', 'skills');

const CHANGE_ID_REGEX = /^[a-z0-9][a-z0-9-]{0,63}$/;

export function isValidChangeId(id: string): boolean {
  return CHANGE_ID_REGEX.test(id) && !id.includes('--');
}

export function slugifyChangeId(input: string): string {
  return input
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);
}

const WINDOWS_RESERVED_BASENAME_REGEX = /^(?:CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\.|$)/i;
const FORBIDDEN_CAPABILITY_CHARS_REGEX = /[\/\\:*?"<>|\x00-\x1f\x7f]/;

/**
 * Safely normalizes a capability directory name with full Unicode/CJK support (e.g. `计费`, `用户-认证`)
 * while preserving legacy ASCII kebab/snake behavior and strictly rejecting traversal, control characters,
 * forbidden filesystem characters, Windows reserved device names, and empty results.
 */
export function sanitizeCapabilityName(raw: string): string {
  const nfc = String(raw ?? '').normalize('NFC').trim();
  if (!nfc || nfc.length > 80) {
    throw new SpecRuleError(
      'INVALID_CAPABILITY_NAME',
      `Invalid capability name "${raw}": must be 1–80 characters.`
    );
  }
  if (
    nfc === '.' ||
    nfc === '..' ||
    nfc.startsWith('.') ||
    nfc.endsWith('.') ||
    FORBIDDEN_CAPABILITY_CHARS_REGEX.test(nfc) ||
    WINDOWS_RESERVED_BASENAME_REGEX.test(nfc)
  ) {
    throw new SpecRuleError(
      'INVALID_CAPABILITY_NAME',
      `Invalid capability name "${raw}": path separators, leading/trailing dots, control chars, and Windows reserved names are disallowed.`
    );
  }

  const isPureAscii = /^[\x20-\x7e]+$/.test(nfc);
  let normalized: string;
  if (isPureAscii) {
    normalized = nfc
      .toLowerCase()
      .replace(/\s+/g, '-')
      .replace(/[^a-z0-9_-]+/g, '-')
      .replace(/-{2,}/g, '-')
      .replace(/^[-_]+|[-_]+$/g, '');
  } else {
    normalized = nfc
      .replace(/\s+/g, '-')
      .replace(/[^\p{L}\p{N}\p{M}_-]+/gu, '-')
      .replace(/-{2,}/g, '-')
      .replace(/^[-_]+|[-_]+$/g, '');
  }

  if (
    !normalized ||
    normalized.length > 80 ||
    normalized === '.' ||
    normalized === '..' ||
    /^\d+$/.test(normalized) ||
    WINDOWS_RESERVED_BASENAME_REGEX.test(normalized)
  ) {
    throw new SpecRuleError(
      'INVALID_CAPABILITY_NAME',
      /^\d+$/.test(normalized)
        ? `Invalid capability name "${raw}": pure-numeric capability names are disallowed. Pass a feature/domain name (e.g. \`--capability auth\`, \`--capability billing\`).`
        : `Invalid capability name "${raw}": normalized name is empty or reserved.`
    );
  }
  return normalized;
}

/**
 * Resolves the SpecRule package root directory whether executed from src/ (vitest)
 * or dist/ (compiled JS).
 */
export function getPackageRoot(): string {
  const currentFile = fileURLToPath(import.meta.url);
  let dir = path.dirname(currentFile);
  for (let i = 0; i < 6; i++) {
    const pkgPath = path.join(dir, 'package.json');
    if (fs.existsSync(pkgPath)) {
      return dir;
    }
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  throw new Error('Unable to resolve SpecRule package root directory.');
}

export function getBundledSkillsDir(): string {
  return path.join(getPackageRoot(), 'skills');
}

export function getBundledHooksDir(): string {
  return path.join(getPackageRoot(), 'hooks');
}

export function getSpecRuleRoot(projectRoot: string): string {
  return path.join(projectRoot, SPECRULE_DIR);
}

export function getConfigPath(projectRoot: string): string {
  return path.join(getSpecRuleRoot(projectRoot), CONFIG_FILE);
}

export function getProjectDocPath(projectRoot: string): string {
  return path.join(getSpecRuleRoot(projectRoot), PROJECT_DOC_FILE);
}

export function getLocalRulesPath(projectRoot: string): string {
  return path.join(getSpecRuleRoot(projectRoot), LOCAL_RULES_FILE);
}

export function getLivingSpecsDir(projectRoot: string): string {
  return path.join(getSpecRuleRoot(projectRoot), SPECS_DIR);
}

export function getChangesDir(projectRoot: string): string {
  return path.join(getSpecRuleRoot(projectRoot), CHANGES_DIR);
}

export function getArchiveDir(projectRoot: string): string {
  return path.join(getChangesDir(projectRoot), ARCHIVE_DIR);
}

export function getChangeDir(projectRoot: string, changeId: string): string {
  if (!isValidChangeId(changeId)) {
    throw new Error(
      `Invalid change id "${changeId}". Use lowercase letters, digits, and single hyphens (e.g. add-oauth-login).`
    );
  }
  return path.join(getChangesDir(projectRoot), changeId);
}

export function toPosixPath(p: string): string {
  return p.split(path.sep).join('/');
}

const MAX_ROOT_DISCOVERY_DEPTH = 32;
let announcedUpwardRoot: string | null = null;

function isSamePathOs(a: string, b: string): boolean {
  const ra = path.resolve(a);
  const rb = path.resolve(b);
  return process.platform === 'win32' ? ra.toLowerCase() === rb.toLowerCase() : ra === rb;
}

function isInsideRootPath(target: string, root: string): boolean {
  const rel = path.relative(root, target);
  if (!rel) return true;
  if (rel === '..' || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel)) return false;
  if (process.platform === 'win32' && /^[A-Za-z]:/.test(rel)) return false;
  return true;
}

/**
 * Discovers the nearest ancestor directory containing a real (non-symlink) `specrule/config.yaml`
 * strictly bounded within the enclosing Git repository (`.git` directory or worktree/submodule `.git` file).
 * Never walks upward outside a Git repository and never crosses above the nearest `.git` boundary.
 */
export function resolveNearestSpecRuleRoot(startCwd: string): {
  root: string;
  resolvedUpward: boolean;
} {
  const resolvedStart = path.resolve(startCwd);
  let canonicalStart = resolvedStart;
  try {
    canonicalStart = fs.realpathSync.native(resolvedStart);
  } catch {
    return { root: startCwd, resolvedUpward: false };
  }

  // Step 1: Locate enclosing valid Git boundary (`.git` dir containing HEAD, or worktree/submodule `.git` file
  // with valid `gitdir: <existing-dir>`). Fail closed immediately on symlinked decoy `.git` or forged `.git` file!
  let gitBoundary: string | null = null;
  let probeDir = canonicalStart;
  for (let depth = 0; depth < MAX_ROOT_DISCOVERY_DEPTH; depth++) {
    const dotGit = path.join(probeDir, '.git');
    let lst: fs.Stats | null = null;
    try {
      lst = fs.lstatSync(dotGit);
    } catch {
      lst = null;
    }
    if (lst) {
      if (lst.isSymbolicLink()) {
        // Decoy symlinked `.git` -> fail closed (never penetrate to outer parent repo)
        return { root: startCwd, resolvedUpward: false };
      }
      if (lst.isDirectory()) {
        try {
          const headLst = fs.lstatSync(path.join(dotGit, 'HEAD'));
          if (!headLst.isSymbolicLink() && headLst.isFile()) {
            gitBoundary = probeDir;
            break;
          }
        } catch {
          // Invalid `.git` dir -> fail closed
        }
        return { root: startCwd, resolvedUpward: false };
      }
      if (lst.isFile()) {
        try {
          const raw = fs.readFileSync(dotGit, 'utf8').slice(0, 1024);
          const m = raw.match(/^\s*gitdir:\s*(.+?)\s*$/im);
          if (m) {
            const targetDir = path.resolve(probeDir, m[1]!);
            if (fs.existsSync(path.join(targetDir, 'HEAD'))) {
              gitBoundary = probeDir;
              break;
            }
          }
        } catch {
          // Invalid `.git` file -> fail closed
        }
        return { root: startCwd, resolvedUpward: false };
      }
      return { root: startCwd, resolvedUpward: false };
    }
    const parent = path.dirname(probeDir);
    if (parent === probeDir) break;
    probeDir = parent;
  }

  if (!gitBoundary) {
    return { root: startCwd, resolvedUpward: false };
  }

  let canonicalGitBoundary = gitBoundary;
  try {
    canonicalGitBoundary = fs.realpathSync.native(gitBoundary);
  } catch {
    return { root: startCwd, resolvedUpward: false };
  }
  if (!isInsideRootPath(canonicalStart, canonicalGitBoundary)) {
    return { root: startCwd, resolvedUpward: false };
  }

  // Step 2: Walk upward from canonicalStart to canonicalGitBoundary looking for real specrule/config.yaml.
  // Fail closed immediately if any encountered `specrule` or `specrule/config.yaml` is a symlink!
  let cur = canonicalStart;
  for (let depth = 0; depth < MAX_ROOT_DISCOVERY_DEPTH; depth++) {
    if (!isInsideRootPath(cur, canonicalGitBoundary)) break;
    const srDir = path.join(cur, SPECRULE_DIR);
    let srLst: fs.Stats | null = null;
    try {
      srLst = fs.lstatSync(srDir);
    } catch {
      srLst = null;
    }
    if (srLst) {
      if (srLst.isSymbolicLink() || !srLst.isDirectory()) {
        return { root: startCwd, resolvedUpward: false };
      }
      try {
        const srReal = fs.realpathSync.native(srDir);
        if (!isInsideRootPath(srReal, canonicalGitBoundary)) {
          return { root: startCwd, resolvedUpward: false };
        }
      } catch {
        return { root: startCwd, resolvedUpward: false };
      }
      const cfgFile = path.join(srDir, CONFIG_FILE);
      let cfgLst: fs.Stats | null = null;
      try {
        cfgLst = fs.lstatSync(cfgFile);
      } catch {
        cfgLst = null;
      }
      if (cfgLst) {
        if (cfgLst.isSymbolicLink() || !cfgLst.isFile()) {
          return { root: startCwd, resolvedUpward: false };
        }
        try {
          const cfgReal = fs.realpathSync.native(cfgFile);
          if (!isInsideRootPath(cfgReal, canonicalGitBoundary)) {
            return { root: startCwd, resolvedUpward: false };
          }
          const sameAsStart = isSamePathOs(cur, canonicalStart);
          return {
            root: sameAsStart ? startCwd : cur,
            resolvedUpward: !sameAsStart
          };
        } catch {
          return { root: startCwd, resolvedUpward: false };
        }
      }
    }
    if (isSamePathOs(cur, canonicalGitBoundary)) break;
    const parent = path.dirname(cur);
    if (parent === cur) break;
    cur = parent;
  }

  return { root: startCwd, resolvedUpward: false };
}

/**
 * Resolves the effective project root for non-`init` CLI commands.
 * Honors an explicit `cwd` override verbatim; otherwise discovers the nearest Git-bounded
 * SpecRule workspace root and logs a single stderr notice (never polluting stdout / `--json`)
 * when resolved upward from a subdirectory.
 */
export function resolveCommandProjectRoot(explicitCwd?: string): string {
  if (explicitCwd) return explicitCwd;
  const { root, resolvedUpward } = resolveNearestSpecRuleRoot(process.cwd());
  if (!resolvedUpward) {
    announcedUpwardRoot = null;
    return root;
  }
  if (announcedUpwardRoot !== root) {
    announcedUpwardRoot = root;
    process.stderr.write(`ℹ [SpecRule] Using project root: ${root}\n`);
  }
  return root;
}
