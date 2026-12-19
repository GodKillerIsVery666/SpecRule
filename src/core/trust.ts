import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { sleepSyncMs, withFileLock, writeFileAtomically } from './atomic-fs.js';

export interface TrustedCommandEntry {
  digest: string;
  commands: string[];
  scriptsDigest?: string;
  trustedAt: string;
}

interface TrustStoreFile {
  version: 1;
  repos: Record<string, TrustedCommandEntry>;
}

export function normalizeRepoKey(projectRoot: string): string {
  let resolved = path.resolve(projectRoot);
  try {
    resolved =
      typeof fs.realpathSync.native === 'function'
        ? fs.realpathSync.native(resolved)
        : fs.realpathSync(resolved);
  } catch {
    try {
      resolved = fs.realpathSync(resolved);
    } catch {
      // Non-existent path in unit tests falls back safely to path.resolve
    }
  }
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

/**
 * Extracts and deterministically canonicalizes `package.json#scripts` (if present)
 * so indirect supply-chain edits to e.g. `scripts.test` invalidate command trust
 * even when `specrule/config.yaml` still says `npm test`.
 */
export function readNormalizedPackageScripts(projectRoot?: string): Array<[string, string]> | null {
  if (!projectRoot) return null;
  const pkgPath = path.join(projectRoot, 'package.json');
  if (!fs.existsSync(pkgPath)) return null;
  try {
    const parsed = JSON.parse(fs.readFileSync(pkgPath, 'utf8')) as {
      scripts?: Record<string, unknown>;
    };
    if (!parsed.scripts || typeof parsed.scripts !== 'object') return [];
    return Object.keys(parsed.scripts)
      .sort()
      .map((key) => [key, String(parsed.scripts![key] ?? '')]);
  } catch {
    // Unparseable package.json gets a sentinel so broken/tampered JSON never matches a clean digest
    return [['__unparseable_package_json__', fs.readFileSync(pkgPath, 'utf8')]];
  }
}

export function computeCommandsDigest(commands: string[], projectRoot?: string): string {
  const cleaned = commands.map((c) => c.trim()).filter(Boolean);
  const scripts = readNormalizedPackageScripts(projectRoot);
  return crypto
    .createHash('sha256')
    .update(JSON.stringify({ commands: cleaned, scripts }))
    .digest('hex')
    .slice(0, 16);
}

/**
 * Returns the user-private trust store path under `$HOME/.specrule/trusted-commands.json`.
 * Never falls back to shared `os.tmpdir()` (prevents local cross-user spoofing and silent loss).
 */
export function getDefaultTrustStorePath(): string {
  const home = os.homedir();
  if (!home) {
    throw new Error('Cannot resolve user home directory for SpecRule trust store.');
  }
  return path.join(home, '.specrule', 'trusted-commands.json');
}

function loadTrustStore(storePath: string): TrustStoreFile {
  const retryCodes = new Set(['EPERM', 'EBUSY', 'EACCES']);
  for (let attempt = 0; attempt < 6; attempt++) {
    try {
      if (!fs.existsSync(storePath)) {
        return { version: 1, repos: {} };
      }
      const parsed = JSON.parse(fs.readFileSync(storePath, 'utf8')) as Partial<TrustStoreFile>;
      if (
        parsed.version === 1 &&
        parsed.repos &&
        typeof parsed.repos === 'object' &&
        !Array.isArray(parsed.repos)
      ) {
        return { version: 1, repos: parsed.repos };
      }
      return { version: 1, repos: {} };
    } catch (err) {
      const code = (err as NodeJS.ErrnoException)?.code;
      if (code && retryCodes.has(code) && attempt < 5) {
        sleepSyncMs(10 + Math.floor(Math.random() * 15));
        continue;
      }
      // Corrupt trust store fails closed (empty trusted set)
      return { version: 1, repos: {} };
    }
  }
  return { version: 1, repos: {} };
}

function saveTrustStore(storePath: string, store: TrustStoreFile): void {
  writeFileAtomically(storePath, `${JSON.stringify(store, null, 2)}\n`);
}

/**
 * Checks whether the exact set of configured verification commands (and current
 * `package.json#scripts` if present) for `projectRoot` has been trusted on this machine.
 * Fails closed on empty command lists, unreadable trust store, or any command/script change.
 */
export function isVerificationTrusted(
  projectRoot: string,
  commands: string[],
  storePath?: string
): boolean {
  const cleaned = commands.map((c) => c.trim()).filter(Boolean);
  if (cleaned.length === 0) return false;
  let resolvedStorePath: string;
  try {
    resolvedStorePath = storePath ?? getDefaultTrustStorePath();
  } catch {
    return false;
  }
  const store = loadTrustStore(resolvedStorePath);
  const entry = store.repos[normalizeRepoKey(projectRoot)];
  if (!entry) return false;
  return entry.digest === computeCommandsDigest(cleaned, projectRoot);
}

/**
 * Checks whether every command in `requiredCommands` is part of the locally trusted,
 * integrity-verified command set for `projectRoot` (allowing e.g. `probeCommand` trusted
 * either standalone or alongside `testCommand`/`lintCommand`/`buildCommand` via `verify --trust`).
 * Fails closed if the trust entry is missing, tampered, or `package.json#scripts` changed.
 */
export function isCommandSetTrusted(
  projectRoot: string,
  requiredCommands: string[],
  storePath?: string
): boolean {
  const cleaned = requiredCommands.map((c) => c.trim()).filter(Boolean);
  if (cleaned.length === 0) return true;
  let resolvedStorePath: string;
  try {
    resolvedStorePath = storePath ?? getDefaultTrustStorePath();
  } catch {
    return false;
  }
  const store = loadTrustStore(resolvedStorePath);
  const entry = store.repos[normalizeRepoKey(projectRoot)];
  if (
    !entry ||
    typeof entry.digest !== 'string' ||
    !Array.isArray(entry.commands) ||
    entry.commands.length === 0 ||
    !entry.commands.every((c): c is string => typeof c === 'string')
  ) {
    return false;
  }
  if (entry.digest !== computeCommandsDigest(entry.commands, projectRoot)) return false;
  const trustedSet = new Set(entry.commands.map((c) => c.trim()).filter(Boolean));
  return cleaned.every((c) => trustedSet.has(c));
}

export interface TrustWriteOptions {
  lockTimeoutMs?: number;
}

/**
 * Adds additional explicitly trusted command(s) (e.g. `probeCommand` via `probe --trust`)
 * while preserving any existing valid trusted commands for `projectRoot`.
 */
export function trustAdditionalVerificationCommands(
  projectRoot: string,
  extraCommands: string[],
  storePath?: string,
  options?: TrustWriteOptions
): TrustedCommandEntry | null {
  const cleanedExtra = extraCommands.map((c) => c.trim()).filter(Boolean);
  if (cleanedExtra.length === 0) return null;
  const resolvedStorePath = storePath ?? getDefaultTrustStorePath();
  return withFileLock(
    `${resolvedStorePath}.lock`,
    () => {
      const store = loadTrustStore(resolvedStorePath);
      const repoKey = normalizeRepoKey(projectRoot);
      const existing = store.repos[repoKey];
      const baseCommands =
        existing &&
        typeof existing.digest === 'string' &&
        Array.isArray(existing.commands) &&
        existing.commands.every((c): c is string => typeof c === 'string') &&
        existing.digest === computeCommandsDigest(existing.commands, projectRoot)
          ? existing.commands
          : [];
      const merged = Array.from(new Set([...baseCommands, ...cleanedExtra]));
      return writeTrustedEntryLocked(projectRoot, merged, resolvedStorePath, store);
    },
    { timeoutMs: options?.lockTimeoutMs }
  );
}

function writeTrustedEntryLocked(
  projectRoot: string,
  cleaned: string[],
  resolvedStorePath: string,
  store: TrustStoreFile
): TrustedCommandEntry {
  const scripts = readNormalizedPackageScripts(projectRoot);
  const entry: TrustedCommandEntry = {
    digest: computeCommandsDigest(cleaned, projectRoot),
    commands: cleaned,
    ...(scripts !== null
      ? {
          scriptsDigest: crypto
            .createHash('sha256')
            .update(JSON.stringify(scripts))
            .digest('hex')
            .slice(0, 12)
        }
      : {}),
    trustedAt: new Date().toISOString()
  };
  store.repos[normalizeRepoKey(projectRoot)] = entry;
  saveTrustStore(resolvedStorePath, store);
  return entry;
}

/**
 * Persists user trust for the exact set of verification commands (bound to current
 * `package.json#scripts`) in `projectRoot`. Uses cross-process advisory file locking around
 * read-modify-write so concurrent workers never suffer Windows `EPERM` or silent lost writes.
 */
export function trustVerificationCommands(
  projectRoot: string,
  commands: string[],
  storePath?: string,
  options?: TrustWriteOptions
): TrustedCommandEntry | null {
  const cleaned = commands.map((c) => c.trim()).filter(Boolean);
  if (cleaned.length === 0) return null;
  const resolvedStorePath = storePath ?? getDefaultTrustStorePath();
  return withFileLock(
    `${resolvedStorePath}.lock`,
    () => {
      const store = loadTrustStore(resolvedStorePath);
      return writeTrustedEntryLocked(projectRoot, cleaned, resolvedStorePath, store);
    },
    { timeoutMs: options?.lockTimeoutMs }
  );
}
