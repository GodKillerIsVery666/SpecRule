import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export interface TrustedCommandEntry {
  digest: string;
  commands: string[];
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

export function computeCommandsDigest(commands: string[]): string {
  return crypto
    .createHash('sha256')
    .update(JSON.stringify(commands.map((c) => c.trim())))
    .digest('hex')
    .slice(0, 16);
}

export function getDefaultTrustStorePath(): string {
  const homeCandidate = path.join(os.homedir(), '.specrule', 'trusted-commands.json');
  try {
    fs.mkdirSync(path.dirname(homeCandidate), { recursive: true });
    return homeCandidate;
  } catch {
    return path.join(os.tmpdir(), 'specrule-trusted-commands.json');
  }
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
    // Ignore corrupt store
  }
  return { version: 1, repos: {} };
}

function saveTrustStore(storePath: string, store: TrustStoreFile): void {
  fs.mkdirSync(path.dirname(storePath), { recursive: true });
  const tmpPath = `${storePath}.${process.pid}.${crypto.randomBytes(3).toString('hex')}.tmp`;
  fs.writeFileSync(tmpPath, `${JSON.stringify(store, null, 2)}\n`, 'utf8');
  fs.renameSync(tmpPath, storePath);
}

/**
 * Checks whether the exact set of configured verification commands for `projectRoot`
 * has previously been trusted on this machine. Any edit to `config.yaml` commands
 * invalidates trust automatically.
 */
export function isVerificationTrusted(
  projectRoot: string,
  commands: string[],
  storePath: string = getDefaultTrustStorePath()
): boolean {
  const cleaned = commands.map((c) => c.trim()).filter(Boolean);
  if (cleaned.length === 0) return true;
  const store = loadTrustStore(storePath);
  const entry = store.repos[normalizeRepoKey(projectRoot)];
  if (!entry) return false;
  return entry.digest === computeCommandsDigest(cleaned);
}

/**
 * Persists user trust for the exact set of verification commands in `projectRoot`.
 */
export function trustVerificationCommands(
  projectRoot: string,
  commands: string[],
  storePath: string = getDefaultTrustStorePath()
): TrustedCommandEntry | null {
  const cleaned = commands.map((c) => c.trim()).filter(Boolean);
  if (cleaned.length === 0) return null;
  const entry: TrustedCommandEntry = {
    digest: computeCommandsDigest(cleaned),
    commands: cleaned,
    trustedAt: new Date().toISOString()
  };
  try {
    const store = loadTrustStore(storePath);
    store.repos[normalizeRepoKey(projectRoot)] = entry;
    saveTrustStore(storePath, store);
  } catch {
    // Never break init/verify if trust store is read-only
  }
  return entry;
}
