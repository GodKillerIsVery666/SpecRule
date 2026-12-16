import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { writeFileAtomically } from './atomic-fs.js';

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

function normalizeRepoKey(projectRoot: string): string {
  const resolved = path.resolve(projectRoot);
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
  try {
    if (!fs.existsSync(storePath)) {
      return { version: 1, repos: {} };
    }
    const parsed = JSON.parse(fs.readFileSync(storePath, 'utf8')) as Partial<TrustStoreFile>;
    if (parsed.version === 1 && parsed.repos && typeof parsed.repos === 'object') {
      return { version: 1, repos: parsed.repos };
    }
  } catch {
    // Corrupt trust store fails closed (empty trusted set)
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
 * Persists user trust for the exact set of verification commands (bound to current
 * `package.json#scripts`) in `projectRoot`. Throws on unwritable trust store (fail-closed).
 */
export function trustVerificationCommands(
  projectRoot: string,
  commands: string[],
  storePath?: string
): TrustedCommandEntry | null {
  const cleaned = commands.map((c) => c.trim()).filter(Boolean);
  if (cleaned.length === 0) return null;
  const resolvedStorePath = storePath ?? getDefaultTrustStorePath();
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
  const store = loadTrustStore(resolvedStorePath);
  store.repos[normalizeRepoKey(projectRoot)] = entry;
  saveTrustStore(resolvedStorePath, store);
  return entry;
}
