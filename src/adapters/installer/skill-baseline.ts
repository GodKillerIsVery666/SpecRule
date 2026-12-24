import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { SpecRuleError } from '../../core/errors.js';
import { getSpecRuleRoot } from '../../core/paths.js';
import { PROTOCOL_MANIFEST_FILE } from '../../core/protocol.js';

export interface ManagedSkillBaseline {
  hasManifest: boolean;
  hashes: Record<string, string>;
  warning?: string;
}

export type ManagedSkillFileAction = 'create' | 'update' | 'unchanged' | 'skip-modified';

export interface ManagedSkillClassification {
  action: ManagedSkillFileAction;
  desiredHash: string;
  preservedBaselineHash?: string;
}

const SHA256_HEX_RE = /^[0-9a-f]{64}$/;

export function normalizeBaselineKey(relPath: string): string {
  return relPath.replace(/\\/g, '/').replace(/^\/+/, '');
}

export function hashSkillContent(content: string): string {
  return crypto
    .createHash('sha256')
    .update(content.replace(/\r\n/g, '\n'), 'utf8')
    .digest('hex');
}

export function lookupBaselineHash(
  baseline: ManagedSkillBaseline,
  relPosix: string
): string | undefined {
  const norm = normalizeBaselineKey(relPosix);
  if (baseline.hashes[norm]) return baseline.hashes[norm];
  if (process.platform === 'win32') {
    const lower = norm.toLowerCase();
    for (const [k, v] of Object.entries(baseline.hashes)) {
      if (k.toLowerCase() === lower) return v;
    }
  }
  return undefined;
}

export function readManagedSkillHashes(projectRoot: string): ManagedSkillBaseline {
  const manifestPath = path.join(getSpecRuleRoot(projectRoot), PROTOCOL_MANIFEST_FILE);
  let lst: fs.Stats;
  try {
    lst = fs.lstatSync(manifestPath);
  } catch (err) {
    if ((err as NodeJS.ErrnoException)?.code === 'ENOENT') {
      return { hasManifest: false, hashes: {} };
    }
    return {
      hasManifest: false,
      hashes: {},
      warning: 'Could not read specrule/protocol.json skill baseline; treating drifted skill files conservatively.'
    };
  }
  if (lst.isSymbolicLink() || !lst.isFile()) {
    return {
      hasManifest: false,
      hashes: {},
      warning: 'specrule/protocol.json is not a regular file; skill baseline could not be loaded.'
    };
  }
  try {
    const parsed = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as {
      managedSkillHashes?: unknown;
    };
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return {
        hasManifest: false,
        hashes: {},
        warning: 'specrule/protocol.json is malformed; skill baseline could not be loaded.'
      };
    }
    if (parsed.managedSkillHashes === undefined) {
      return { hasManifest: false, hashes: {} };
    }
    if (
      !parsed.managedSkillHashes ||
      typeof parsed.managedSkillHashes !== 'object' ||
      Array.isArray(parsed.managedSkillHashes)
    ) {
      return {
        hasManifest: false,
        hashes: {},
        warning: 'specrule/protocol.json#managedSkillHashes is malformed; treating drifted skill files conservatively.'
      };
    }
    const hashes: Record<string, string> = {};
    for (const [k, v] of Object.entries(parsed.managedSkillHashes as Record<string, unknown>)) {
      if (typeof k === 'string' && typeof v === 'string' && SHA256_HEX_RE.test(v)) {
        hashes[normalizeBaselineKey(k)] = v;
      }
    }
    return { hasManifest: true, hashes };
  } catch {
    return {
      hasManifest: false,
      hashes: {},
      warning: 'specrule/protocol.json contains invalid JSON; treating drifted skill files conservatively.'
    };
  }
}

export function classifyManagedSkillFile(
  absFile: string,
  relPosix: string,
  desiredContent: string,
  baseline: ManagedSkillBaseline,
  protectUserEdits: boolean
): ManagedSkillClassification {
  const desiredHash = hashSkillContent(desiredContent);
  let lst: fs.Stats;
  try {
    lst = fs.lstatSync(absFile);
  } catch (err) {
    if ((err as NodeJS.ErrnoException)?.code === 'ENOENT') {
      return { action: 'create', desiredHash };
    }
    throw err;
  }
  if (lst.isSymbolicLink()) {
    throw new SpecRuleError(
      'ADAPTER_SYMLINK_ESCAPE',
      `ADAPTER_SYMLINK_ESCAPE: Refusing managed skill file symlink at "${relPosix}".`
    );
  }
  const recordedBaseline = lookupBaselineHash(baseline, relPosix);
  if (!lst.isFile()) {
    if (protectUserEdits) {
      return {
        action: 'skip-modified',
        desiredHash,
        preservedBaselineHash: recordedBaseline
      };
    }
    throw new SpecRuleError(
      'INVALID_ARGUMENT',
      `Refusing to overwrite non-file path at "${relPosix}". Remove it manually before running --force.`
    );
  }

  const currentContent = fs.readFileSync(absFile, 'utf8');
  const currentHash = hashSkillContent(currentContent);
  if (currentHash === desiredHash) {
    return { action: 'unchanged', desiredHash };
  }
  if (!protectUserEdits) {
    return { action: 'update', desiredHash };
  }
  if (recordedBaseline && currentHash === recordedBaseline) {
    return { action: 'update', desiredHash };
  }
  return {
    action: 'skip-modified',
    desiredHash,
    preservedBaselineHash: recordedBaseline
  };
}

export function isUnmodifiedManagedFile(
  absFile: string,
  relPosix: string,
  baseline: ManagedSkillBaseline
): boolean {
  const recordedBaseline = lookupBaselineHash(baseline, relPosix);
  if (!recordedBaseline) return false;
  try {
    const lst = fs.lstatSync(absFile);
    if (lst.isSymbolicLink() || !lst.isFile()) return false;
    return hashSkillContent(fs.readFileSync(absFile, 'utf8')) === recordedBaseline;
  } catch {
    return false;
  }
}
