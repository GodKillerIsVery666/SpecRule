import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { SpecRuleConfig, SpecStoreConfig } from '../types.js';
import { writeFileAtomically } from './atomic-fs.js';
import { getSpecRuleRoot, toPosixPath } from './paths.js';
import {
  collectMarkdownFiles,
  computeMarkdownTreeContentSha,
  copyMarkdownTreeAndHash,
  isRealNonSymlinkContained,
  replaceDirectoryCleanly,
  STORES_CACHE_DIR_NAME,
  stripWinLongPrefix
} from './stores-fs.js';

export { STORES_CACHE_DIR_NAME };
export const STORES_LOCK_FILE_NAME = 'stores.lock';

const VALID_STORE_NAME_REGEX = /^[a-z0-9][a-z0-9_-]{0,63}$/i;
const SAFE_GIT_REF_REGEX = /^[a-zA-Z0-9._/@-]+$/;

export interface StoreLockEntry {
  source: string;
  sha: string;
  contentSha?: string;
  ref?: string;
  subdir?: string;
  syncedAt: string;
}

export interface StoresLockFile {
  version: 1;
  updatedAt: string;
  stores: Record<string, StoreLockEntry>;
}

export interface SyncStoreItemResult {
  name: string;
  status: 'synced' | 'cached-fallback' | 'failed';
  sha?: string;
  contentSha?: string;
  cacheDir?: string;
  message?: string;
}

export interface SyncStoresResult {
  ok: boolean;
  items: SyncStoreItemResult[];
  warnings: string[];
  errors: string[];
  lockPath: string | null;
}

export interface CachedStoreSpecFile {
  storeName: string;
  capability: string;
  namespacedCapability: string;
  sourceTag: string;
  relCachePath: string;
  absPath: string;
  markdown: string;
}

export interface LoadedStoresContext {
  specs: CachedStoreSpecFile[];
  warnings: string[];
  missingStores: string[];
  invalidStores: string[];
}

export function isValidStoreName(name: unknown): boolean {
  return typeof name === 'string' && VALID_STORE_NAME_REGEX.test(name.trim());
}

export function getStoresCacheRoot(projectRoot: string): string {
  return path.join(getSpecRuleRoot(projectRoot), STORES_CACHE_DIR_NAME);
}

export function getStoresLockPath(projectRoot: string): string {
  return path.join(getSpecRuleRoot(projectRoot), STORES_LOCK_FILE_NAME);
}

export function loadStoresLockWithStatus(projectRoot: string): {
  lock: StoresLockFile;
  corrupt: boolean;
  exists: boolean;
} {
  const lockPath = getStoresLockPath(projectRoot);
  let exists = false;
  try {
    const lst = fs.lstatSync(lockPath);
    exists = true;
    if (lst.isSymbolicLink() || !lst.isFile()) {
      return {
        lock: { version: 1, updatedAt: new Date().toISOString(), stores: {} },
        corrupt: true,
        exists: true
      };
    }
  } catch {
    exists = false;
  }
  if (exists) {
    try {
      const parsed = JSON.parse(fs.readFileSync(lockPath, 'utf8')) as Partial<StoresLockFile>;
      if (
        parsed &&
        parsed.version === 1 &&
        parsed.stores &&
        typeof parsed.stores === 'object' &&
        !Array.isArray(parsed.stores)
      ) {
        const sanitizedStores: Record<string, StoreLockEntry> = {};
        for (const [key, val] of Object.entries(parsed.stores)) {
          if (!val || typeof val !== 'object' || Array.isArray(val)) continue;
          const rec = val as Partial<StoreLockEntry>;
          if (typeof rec.source !== 'string' || typeof rec.sha !== 'string') continue;
          sanitizedStores[key] = {
            source: rec.source,
            sha: rec.sha,
            ...(typeof rec.contentSha === 'string' && rec.contentSha.trim()
              ? { contentSha: rec.contentSha.trim() }
              : {}),
            ...(typeof rec.ref === 'string' ? { ref: rec.ref } : {}),
            ...(typeof rec.subdir === 'string' ? { subdir: rec.subdir } : {}),
            syncedAt: typeof rec.syncedAt === 'string' ? rec.syncedAt : new Date().toISOString()
          };
        }
        return {
          lock: {
            version: 1,
            updatedAt:
              typeof parsed.updatedAt === 'string'
                ? parsed.updatedAt
                : new Date().toISOString(),
            stores: sanitizedStores
          },
          corrupt: false,
          exists: true
        };
      }
      return {
        lock: { version: 1, updatedAt: new Date().toISOString(), stores: {} },
        corrupt: true,
        exists: true
      };
    } catch {
      return {
        lock: { version: 1, updatedAt: new Date().toISOString(), stores: {} },
        corrupt: true,
        exists: true
      };
    }
  }
  return {
    lock: { version: 1, updatedAt: new Date().toISOString(), stores: {} },
    corrupt: false,
    exists: false
  };
}

export function loadStoresLock(projectRoot: string): StoresLockFile {
  return loadStoresLockWithStatus(projectRoot).lock;
}

function validateSafeSubdir(subdir?: string): string | null {
  if (!subdir?.trim()) return '';
  const cleaned = toPosixPath(subdir.trim()).replace(/^\/+/, '').replace(/\/+$/, '');
  if (!cleaned) return '';
  if (cleaned.includes('..') || path.isAbsolute(cleaned)) {
    return null;
  }
  return cleaned;
}

function prevLockMatchesStoreConfig(
  prevLock: StoreLockEntry | undefined,
  store: SpecStoreConfig,
  safeSubdir: string
): boolean {
  if (!prevLock || !prevLock.sha) return false;
  const expectedSource = (store.git ? store.git : store.path ?? '').trim();
  const expectedRef = (store.ref ?? '').trim();
  const prevSubdir = validateSafeSubdir(prevLock.subdir) ?? '';
  return (
    prevLock.source.trim() === expectedSource &&
    (prevLock.ref ?? '').trim() === expectedRef &&
    prevSubdir === safeSubdir
  );
}

function resolveContainedSubdir(baseRoot: string, safeSubdir: string, label: string): string {
  if (!fs.existsSync(baseRoot) || !fs.statSync(baseRoot).isDirectory()) {
    throw new Error(`Store root directory not found for "${label}".`);
  }
  const realBase = fs.realpathSync(baseRoot);
  if (!safeSubdir) return baseRoot;

  let cur = baseRoot;
  for (const seg of safeSubdir.split('/')) {
    cur = path.join(cur, seg);
    if (!fs.existsSync(cur)) {
      throw new Error(`Subdir "${safeSubdir}" not found inside store "${label}".`);
    }
    if (fs.lstatSync(cur).isSymbolicLink()) {
      throw new Error(
        `Refusing symlink/junction in store subdir "${safeSubdir}" for "${label}".`
      );
    }
    if (!fs.statSync(cur).isDirectory()) {
      throw new Error(`Subdir "${safeSubdir}" is not a directory inside store "${label}".`);
    }
  }
  const realTarget = fs.realpathSync(cur);
  const rel = path.relative(realBase, realTarget);
  if (rel.startsWith('..') || path.isAbsolute(rel)) {
    throw new Error(
      `Refusing store subdir "${safeSubdir}" escaping store root for "${label}".`
    );
  }
  return cur;
}

function syncSingleStore(
  projectRoot: string,
  store: SpecStoreConfig,
  cacheRoot: string,
  prevLock: StoreLockEntry | undefined
): SyncStoreItemResult {
  const name = typeof store.name === 'string' ? store.name.trim() : '';
  if (!isValidStoreName(name)) {
    return {
      name: String(store.name ?? ''),
      status: 'failed',
      message: `Invalid store name "${String(store.name ?? '')}". Use alphanumeric characters, hyphens, and underscores only (no path traversal).`
    };
  }

  const safeSubdir = validateSafeSubdir(store.subdir);
  if (safeSubdir === null) {
    return {
      name,
      status: 'failed',
      message: `Invalid store subdir "${store.subdir}" for store "${name}".`
    };
  }

  const finalDir = path.join(cacheRoot, name);
  const relCheck = path.relative(cacheRoot, finalDir);
  if (relCheck.startsWith('..') || path.isAbsolute(relCheck)) {
    return {
      name,
      status: 'failed',
      message: `Refusing store path escaping specrule/.stores/: "${name}".`
    };
  }
  const hasExistingCache = fs.existsSync(finalDir);
  const tmpDir = path.join(cacheRoot, `.tmp-${name}-${process.pid}-${crypto.randomBytes(3).toString('hex')}`);
  const cloneDir = `${tmpDir}-clone`;

  try {
    if (store.path) {
      const resolvedSrc = path.resolve(projectRoot, store.path);
      if (!fs.existsSync(resolvedSrc) || !fs.statSync(resolvedSrc).isDirectory()) {
        throw new Error(`Local store path not found: "${store.path}"`);
      }
      const effectiveSrc = resolveContainedSubdir(resolvedSrc, safeSubdir, name);
      const { sha } = copyMarkdownTreeAndHash(effectiveSrc, tmpDir);
      replaceDirectoryCleanly(tmpDir, finalDir);
      return { name, status: 'synced', sha, contentSha: sha, cacheDir: finalDir };
    }

    if (store.git) {
      const gitUrl = store.git.trim();
      if (gitUrl.startsWith('-')) {
        throw new Error(`Refusing unsafe Git URL starting with "-": "${gitUrl}"`);
      }
      const ref = store.ref?.trim();
      if (ref && (!SAFE_GIT_REF_REGEX.test(ref) || ref.startsWith('-') || ref.includes('..'))) {
        throw new Error(`Refusing unsafe Git ref "${ref}" for store "${name}".`);
      }

      fs.mkdirSync(path.dirname(cloneDir), { recursive: true });
      const cloneArgs = ['clone', '--depth', '1'];
      if (ref) cloneArgs.push('--branch', ref);
      cloneArgs.push('--', gitUrl, cloneDir);

      const res = spawnSync('git', cloneArgs, {
        cwd: projectRoot,
        encoding: 'utf8',
        timeout: 60_000,
        env: { ...process.env, GIT_TERMINAL_PROMPT: '0' }
      });
      if (res.status !== 0) {
        throw new Error(
          `git clone failed for store "${name}": ${(res.stderr || res.stdout || `exit ${res.status}`).trim()}`
        );
      }

      const revRes = spawnSync('git', ['rev-parse', '--short=12', 'HEAD'], {
        cwd: cloneDir,
        encoding: 'utf8'
      });
      const commitSha = revRes.status === 0 && revRes.stdout.trim() ? revRes.stdout.trim() : '';

      const effectiveSrc = resolveContainedSubdir(cloneDir, safeSubdir, name);
      const { sha: contentSha } = copyMarkdownTreeAndHash(effectiveSrc, tmpDir);
      fs.rmSync(cloneDir, { recursive: true, force: true });
      replaceDirectoryCleanly(tmpDir, finalDir);
      return { name, status: 'synced', sha: commitSha || contentSha, contentSha, cacheDir: finalDir };
    }

    throw new Error(`Store "${name}" must specify either "path" or "git".`);
  } catch (err) {
    if (fs.existsSync(cloneDir)) {
      fs.rmSync(cloneDir, { recursive: true, force: true });
    }
    if (fs.existsSync(tmpDir)) {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
    const reason = err instanceof Error ? err.message : String(err);
    if (hasExistingCache && prevLockMatchesStoreConfig(prevLock, store, safeSubdir)) {
      return {
        name,
        status: 'cached-fallback',
        sha: prevLock!.sha,
        cacheDir: finalDir,
        message: `Store "${name}" sync failed (${reason}); using cached snapshot @${prevLock!.sha}.`
      };
    }
    return {
      name,
      status: 'failed',
      message: reason
    };
  }
}

/**
 * Synchronizes all configured read-only `stores:` into `specrule/.stores/<name>/` and writes `specrule/stores.lock`.
 * Prunes unconfigured/stale cached store directories and lockfile entries when stores are removed.
 * Fails closed (`ok: false`) if any store has an invalid name or fails with no matching cached snapshot.
 */
export function syncSpecStores(
  projectRoot: string,
  config: SpecRuleConfig
): SyncStoresResult {
  const configured = config.stores ?? [];
  const srRoot = getSpecRuleRoot(projectRoot);
  const cacheRoot = getStoresCacheRoot(projectRoot);
  const lockPath = getStoresLockPath(projectRoot);

  // Hard fail-closed symlink/junction defense BEFORE any readdirSync/rmSync/writeFileAtomically
  for (const guarded of [srRoot, cacheRoot, lockPath]) {
    try {
      if (fs.lstatSync(guarded).isSymbolicLink()) {
        return {
          ok: false,
          items: [],
          warnings: [],
          errors: [
            `STORE_SYMLINK_ESCAPE: Refusing to sync/prune stores because "${toPosixPath(path.relative(projectRoot, guarded))}" is a symbolic link or junction.`
          ],
          lockPath: null
        };
      }
    } catch (err) {
      if ((err as NodeJS.ErrnoException)?.code !== 'ENOENT') {
        return {
          ok: false,
          items: [],
          warnings: [],
          errors: [
            `STORE_SYMLINK_ESCAPE: Unable to verify store path safety for "${toPosixPath(path.relative(projectRoot, guarded))}".`
          ],
          lockPath: null
        };
      }
    }
  }

  if (configured.length === 0) {
    if (fs.existsSync(cacheRoot)) {
      fs.rmSync(cacheRoot, { recursive: true, force: true });
    }
    if (fs.existsSync(lockPath)) {
      fs.rmSync(lockPath, { force: true });
    }
    return { ok: true, items: [], warnings: [], errors: [], lockPath: null };
  }

  fs.mkdirSync(cacheRoot, { recursive: true });
  const prevLockFile = loadStoresLock(projectRoot);
  const nextLockStores: Record<string, StoreLockEntry> = {};
  const items: SyncStoreItemResult[] = [];
  const warnings: string[] = [];
  const errors: string[] = [];
  const now = new Date().toISOString();
  const configuredValidNames = new Set<string>();

  for (const store of configured) {
    const trimmedName = typeof store.name === 'string' ? store.name.trim() : '';
    if (isValidStoreName(trimmedName)) {
      configuredValidNames.add(trimmedName);
    }
    const prev = prevLockFile.stores[trimmedName];
    const item = syncSingleStore(projectRoot, store, cacheRoot, prev);
    items.push(item);
    if (item.status === 'synced' && item.sha) {
      nextLockStores[trimmedName] = {
        source: (store.git ? store.git : store.path ?? '').trim(),
        sha: item.sha,
        ...(item.contentSha ? { contentSha: item.contentSha } : {}),
        ...(store.ref ? { ref: store.ref.trim() } : {}),
        ...(store.subdir ? { subdir: store.subdir.trim() } : {}),
        syncedAt: now
      };
    } else if (item.status === 'cached-fallback' && prev) {
      nextLockStores[trimmedName] = prev;
      if (item.message) warnings.push(item.message);
    } else {
      if (isValidStoreName(trimmedName)) {
        const staleDir = path.join(cacheRoot, trimmedName);
        if (fs.existsSync(staleDir)) {
          fs.rmSync(staleDir, { recursive: true, force: true });
        }
      }
      errors.push(item.message ?? `Failed to sync store "${trimmedName}".`);
    }
  }

  // Prune stale unconfigured directories inside specrule/.stores/
  if (fs.existsSync(cacheRoot)) {
    for (const entry of fs.readdirSync(cacheRoot, { withFileTypes: true })) {
      if (!configuredValidNames.has(entry.name)) {
        fs.rmSync(path.join(cacheRoot, entry.name), { recursive: true, force: true });
      }
    }
  }

  let writtenLockPath: string | null = null;
  if (Object.keys(nextLockStores).length > 0) {
    const nextLock: StoresLockFile = {
      version: 1,
      updatedAt: now,
      stores: nextLockStores
    };
    writeFileAtomically(lockPath, `${JSON.stringify(nextLock, null, 2)}\n`);
    writtenLockPath = lockPath;
  } else if (fs.existsSync(lockPath)) {
    fs.rmSync(lockPath, { force: true });
  }

  return {
    ok: errors.length === 0,
    items,
    warnings,
    errors,
    lockPath: writtenLockPath
  };
}

/**
 * Reads cached read-only external store specs from `specrule/.stores/<name>/` without performing network I/O.
 */
export function loadCachedStoreSpecs(
  projectRoot: string,
  config: SpecRuleConfig
): LoadedStoresContext {
  const configured = config.stores ?? [];
  const specs: CachedStoreSpecFile[] = [];
  const warnings: string[] = [];
  const missingStores: string[] = [];
  const invalidStores: string[] = [];

  if (configured.length === 0) {
    return { specs, warnings, missingStores, invalidStores };
  }

  const srRoot = getSpecRuleRoot(projectRoot);
  const cacheRoot = getStoresCacheRoot(projectRoot);
  const lockPath = getStoresLockPath(projectRoot);
  const lockStatus = loadStoresLockWithStatus(projectRoot);
  const lock = lockStatus.lock;
  let canonicalRoot = path.resolve(projectRoot);
  try {
    canonicalRoot = stripWinLongPrefix(fs.realpathSync.native(canonicalRoot));
  } catch {
    return { specs, warnings, missingStores, invalidStores };
  }
  const safeRoots =
    isRealNonSymlinkContained(srRoot, 'dir', canonicalRoot) &&
    (!fs.existsSync(cacheRoot) || isRealNonSymlinkContained(cacheRoot, 'dir', canonicalRoot));
  if (!safeRoots) {
    for (const s of configured) {
      const n = typeof s.name === 'string' ? s.name.trim() : '';
      if (n) invalidStores.push(n);
    }
    warnings.push(
      'STORE_SYMLINK_ESCAPE: Refusing symlink/junction in specrule/ or specrule/.stores/.'
    );
    return { specs, warnings, missingStores, invalidStores };
  }
  if (lockStatus.exists && !isRealNonSymlinkContained(lockPath, 'file', canonicalRoot)) {
    for (const s of configured) {
      const n = typeof s.name === 'string' ? s.name.trim() : '';
      if (n) invalidStores.push(n);
    }
    warnings.push(
      'STORE_SYMLINK_ESCAPE: Refusing symlink/junction at specrule/stores.lock.'
    );
    return { specs, warnings, missingStores, invalidStores };
  }
  if (lockStatus.corrupt) {
    for (const s of configured) {
      const n = typeof s.name === 'string' ? s.name.trim() : '';
      if (n) invalidStores.push(n);
    }
    warnings.push(
      'STORE_CACHE_TAMPERED: specrule/stores.lock is corrupt or tampered — run `specrule update` to restore.'
    );
    return { specs, warnings, missingStores, invalidStores };
  }

  for (const store of configured) {
    const name = typeof store.name === 'string' ? store.name.trim() : '';
    if (!isValidStoreName(name)) {
      invalidStores.push(String(store.name ?? ''));
      warnings.push(
        `Ignored invalid store name "${String(store.name ?? '')}" in specrule/config.yaml.`
      );
      continue;
    }

    const safeSubdir = validateSafeSubdir(store.subdir);
    if (safeSubdir === null) {
      invalidStores.push(name);
      warnings.push(
        `Ignored invalid store subdir "${String(store.subdir ?? '')}" for store "${name}" in specrule/config.yaml.`
      );
      continue;
    }

    const storeDir = path.join(cacheRoot, name);
    const lockEntry = lock.stores[name];
    let storeLst: fs.Stats | null = null;
    try {
      storeLst = fs.lstatSync(storeDir);
    } catch {
      storeLst = null;
    }
    if (storeLst && !isRealNonSymlinkContained(storeDir, 'dir', canonicalRoot)) {
      invalidStores.push(name);
      warnings.push(
        `STORE_SYMLINK_ESCAPE: Shared spec store cache "specrule/.stores/${name}" is a symlink/junction or escapes repository root — refusing to load.`
      );
      continue;
    }
    if (!storeLst) {
      missingStores.push(name);
      warnings.push(
        `Shared spec store "${name}" is not cached or its lockfile does not match specrule/config.yaml — run \`specrule update\` to fetch it.`
      );
      continue;
    }
    if (!prevLockMatchesStoreConfig(lockEntry, store, safeSubdir)) {
      invalidStores.push(name);
      warnings.push(
        `STORE_CACHE_TAMPERED: Cached store "${name}" exists in specrule/.stores/ without a matching entry in stores.lock — run \`specrule update\` to restore.`
      );
      continue;
    }

    const internalEscapes: string[] = [];
    const actualContentSha = computeMarkdownTreeContentSha(storeDir, internalEscapes);
    if (internalEscapes.length > 0) {
      invalidStores.push(name);
      warnings.push(
        `STORE_SYMLINK_ESCAPE: Shared spec store cache "specrule/.stores/${name}" contains symlink/junction escape ("${internalEscapes[0]}") — refusing to load.`
      );
      continue;
    }

    const expectedContentSha = lockEntry!.contentSha ?? (store.path ? lockEntry!.sha : undefined);
    if (!expectedContentSha) {
      invalidStores.push(name);
      warnings.push(
        `STORE_CACHE_TAMPERED: Read-only store "${name}" is missing contentSha in stores.lock — run \`specrule update\` to restore.`
      );
      continue;
    }
    if (actualContentSha !== expectedContentSha) {
      invalidStores.push(name);
      warnings.push(
        `STORE_CACHE_TAMPERED: Read-only store "${name}" cache content hash (${actualContentSha}) does not match stores.lock (${expectedContentSha}) — run \`specrule update\` to restore.`
      );
      continue;
    }

    const sha = lockEntry!.sha;
    const sourceTag = `store:${name}@${sha}`;
    const nestedSpecsDir = path.join(storeDir, 'specs');
    const hasSafeNestedSpecs =
      fs.existsSync(nestedSpecsDir) && isRealNonSymlinkContained(nestedSpecsDir, 'dir', canonicalRoot);
    const searchRoot = hasSafeNestedSpecs ? nestedSpecsDir : storeDir;

    const mdFiles: string[] = [];
    collectMarkdownFiles(searchRoot, searchRoot, mdFiles);
    for (const rel of mdFiles.sort()) {
      const absPath = path.join(searchRoot, ...rel.split('/'));
      const parts = rel.split('/');
      const cap =
        parts.length >= 2 && parts[parts.length - 1]!.toLowerCase() === 'spec.md'
          ? parts.slice(0, -1).join('/')
          : rel.replace(/\.md$/i, '');
      const normalizedCap = cap.trim() || name;
      specs.push({
        storeName: name,
        capability: normalizedCap,
        namespacedCapability: `store:${name}/${normalizedCap}`,
        sourceTag,
        relCachePath: toPosixPath(path.relative(projectRoot, absPath)),
        absPath,
        markdown: fs.readFileSync(absPath, 'utf8')
      });
    }
  }

  return { specs, warnings, missingStores, invalidStores };
}
