import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { SpecRuleError } from './errors.js';

export const SPECRULE_DIR = 'specrule';
export const CONFIG_FILE = 'config.yaml';
export const PROJECT_DOC_FILE = 'project.md';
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
    WINDOWS_RESERVED_BASENAME_REGEX.test(normalized)
  ) {
    throw new SpecRuleError(
      'INVALID_CAPABILITY_NAME',
      `Invalid capability name "${raw}": normalized name is empty or reserved.`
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
