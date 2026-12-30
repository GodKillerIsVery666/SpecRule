import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const EXCLUDED_CHANGE_DIR_REGEX = /^specrule\/changes\//i;
const EXCLUDED_SPECRULE_INTERNALS =
  /^specrule\/(?:\.backup\/|protocol\.json$|\.view\.html$|spec-index\.json$|local-rules\.md$)/i;

const NON_GIT_SKIP_DIRS = new Set([
  '.git',
  'node_modules',
  'dist',
  '.venv',
  'venv',
  '__pycache__',
  'target',
  'build',
  '.gradle',
  'obj',
  '.next',
  '.nuxt',
  'coverage'
]);

interface CachedFileHash {
  size: number;
  mtimeNs: string;
  ctimeNs: string;
  sha256: string;
}

interface DiskFingerprintCache {
  version: 2;
  entries: Record<string, CachedFileHash>;
}

/**
 * Returns the cross-process disk cache path in the OS temp directory (zero repo clutter).
 */
export function getFingerprintCachePath(projectRoot: string): string {
  const resolved = path.resolve(projectRoot);
  const normalizedRoot =
    process.platform === 'win32' || process.platform === 'darwin'
      ? resolved.toLowerCase()
      : resolved;
  const repoKey = crypto
    .createHash('sha256')
    .update(normalizedRoot)
    .digest('hex')
    .slice(0, 16);
  return path.join(os.tmpdir(), 'specrule-fp-cache', `${repoKey}.json`);
}

function loadDiskCache(cachePath: string): Record<string, CachedFileHash> {
  try {
    if (!fs.existsSync(cachePath)) return {};
    const parsed = JSON.parse(
      fs.readFileSync(cachePath, 'utf8')
    ) as Partial<DiskFingerprintCache>;
    if (parsed.version === 2 && parsed.entries && typeof parsed.entries === 'object') {
      return parsed.entries;
    }
  } catch {
    // Ignore corrupt or inaccessible cache
  }
  return {};
}

function saveDiskCache(
  cachePath: string,
  entries: Record<string, CachedFileHash>
): void {
  const tmpPath = `${cachePath}.${process.pid}.${crypto.randomBytes(3).toString('hex')}.tmp`;
  try {
    fs.mkdirSync(path.dirname(cachePath), { recursive: true });
    const payload: DiskFingerprintCache = { version: 2, entries };
    fs.writeFileSync(tmpPath, JSON.stringify(payload), 'utf8');
    fs.renameSync(tmpPath, cachePath);
  } catch {
    try {
      if (fs.existsSync(tmpPath)) fs.rmSync(tmpPath, { force: true });
    } catch {}
    // Best-effort cache persistence; never fail fingerprinting on temp-dir error
  }
}

const RACY_MTIME_WINDOW_MS = 1500;

function stripWinLongPrefix(p: string): string {
  return process.platform === 'win32' && p.startsWith('\\\\?\\') ? p.slice(4) : p;
}

function isRealPathInsideRoot(rootReal: string, targetReal: string): boolean {
  const normRoot = stripWinLongPrefix(path.resolve(rootReal));
  const normTarget = stripWinLongPrefix(path.resolve(targetReal));
  const cmpRoot = process.platform === 'win32' ? normRoot.toLowerCase() : normRoot;
  const cmpTarget = process.platform === 'win32' ? normTarget.toLowerCase() : normTarget;
  return cmpTarget === cmpRoot || cmpTarget.startsWith(cmpRoot + path.sep);
}

type InspectedPath =
  | { kind: 'missing' }
  | { kind: 'symlink-ancestor'; linkRel: string; linkTarget: string }
  | { kind: 'symlink-leaf'; linkTarget: string }
  | { kind: 'outside' }
  | { kind: 'dir' }
  | { kind: 'file'; absPath: string; lstat: fs.BigIntStats };

type AncestorDirCacheEntry =
  | { ok: true }
  | { ok: false; kind: 'missing' }
  | { ok: false; kind: 'symlink-ancestor'; linkRel: string; linkTarget: string };

function inspectPathNoSymlinkFollow(
  projectRoot: string,
  rootReal: string,
  relPosix: string,
  ancestorDirCache?: Map<string, AncestorDirCacheEntry>
): InspectedPath {
  const rootAbs = path.resolve(projectRoot);
  const parts = relPosix.split('/').filter(Boolean);
  if (parts.length === 0 || parts.some((p) => p === '.' || p === '..')) {
    return { kind: 'outside' };
  }
  let cur = rootAbs;
  let prefixKey = '';
  for (let i = 0; i < parts.length; i++) {
    const part = parts[i]!;
    cur = path.join(cur, part);
    const isLeaf = i === parts.length - 1;
    if (!isLeaf) {
      prefixKey = prefixKey ? `${prefixKey}/${part}` : part;
      const cached = ancestorDirCache?.get(prefixKey);
      if (cached) {
        if (cached.ok) continue;
        if (cached.kind === 'missing') return { kind: 'missing' };
        return { kind: 'symlink-ancestor', linkRel: cached.linkRel, linkTarget: cached.linkTarget };
      }
    }
    let lst: fs.BigIntStats;
    try {
      lst = fs.lstatSync(cur, { bigint: true });
    } catch {
      if (!isLeaf) ancestorDirCache?.set(prefixKey, { ok: false, kind: 'missing' });
      return { kind: 'missing' };
    }
    let isLink = lst.isSymbolicLink();
    // On Windows NTFS, also verify directory realpath containment to catch Junctions/reparse points reliably
    if (!isLink && lst.isDirectory()) {
      try {
        const curReal = fs.realpathSync.native(cur);
        if (!isRealPathInsideRoot(rootReal, curReal)) {
          isLink = true;
        }
      } catch {
        isLink = true;
      }
    }
    if (isLink) {
      let linkTarget = '';
      try {
        linkTarget = fs.readlinkSync(cur, 'utf8');
      } catch {
        linkTarget = '<unreadable-link>';
      }
      if (!isLeaf) {
        const linkRel = parts.slice(0, i + 1).join('/');
        ancestorDirCache?.set(prefixKey, { ok: false, kind: 'symlink-ancestor', linkRel, linkTarget });
        return { kind: 'symlink-ancestor', linkRel, linkTarget };
      }
      return { kind: 'symlink-leaf', linkTarget };
    }
    if (!isLeaf) {
      if (lst.isDirectory()) {
        ancestorDirCache?.set(prefixKey, { ok: true });
      }
      continue;
    }
    if (lst.isDirectory()) return { kind: 'dir' };
    try {
      const leafReal = fs.realpathSync.native(cur);
      if (!isRealPathInsideRoot(rootReal, leafReal)) {
        return { kind: 'outside' };
      }
    } catch {
      return { kind: 'outside' };
    }
    return { kind: 'file', absPath: cur, lstat: lst };
  }
  return { kind: 'missing' };
}

function hashFileWithCache(
  relPath: string,
  absPath: string,
  stat: fs.BigIntStats,
  cache: Record<string, CachedFileHash>,
  nextCache: Record<string, CachedFileHash>
): { digest: string; hit: boolean } {
  if (!stat.isFile()) {
    return { digest: `NONFILE:${stat.size.toString()}`, hit: true };
  }
  const size = Number(stat.size);
  const mtimeNs = stat.mtimeNs.toString();
  const ctimeNs = stat.ctimeNs.toString();
  const mtimeMs = Number(stat.mtimeNs / 1_000_000n);
  const isRacy = Math.abs(Date.now() - mtimeMs) < RACY_MTIME_WINDOW_MS;
  const cached = cache[relPath];
  if (
    !isRacy &&
    cached &&
    cached.size === size &&
    cached.mtimeNs === mtimeNs &&
    cached.ctimeNs === ctimeNs
  ) {
    nextCache[relPath] = cached;
    return { digest: cached.sha256, hit: true };
  }
  const digest = crypto
    .createHash('sha256')
    .update(fs.readFileSync(absPath))
    .digest('hex');
  nextCache[relPath] = {
    size,
    mtimeNs,
    ctimeNs,
    sha256: digest
  };
  return { digest, hit: false };
}

function listFilesViaGit(projectRoot: string): string[] | null {
  if (!fs.existsSync(path.join(projectRoot, '.git'))) {
    return null;
  }
  const proc = spawnSync(
    'git',
    ['-c', 'core.quotepath=false', 'ls-files', '-co', '--exclude-standard', '-z'],
    {
      cwd: projectRoot,
      encoding: 'utf8',
      maxBuffer: 20 * 1024 * 1024
    }
  );
  if (proc.status !== 0 || proc.error) {
    return null;
  }
  return (proc.stdout ?? '')
    .split('\0')
    .filter((entry) => entry.length > 0)
    .map((entry) => entry.replace(/\\/g, '/'));
}

function walkNonGitFiles(
  rootDir: string,
  rootReal: string,
  currentDir: string,
  acc: string[]
): void {
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(currentDir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    const abs = path.join(currentDir, entry.name);
    const rel = path.relative(rootDir, abs).split(path.sep).join('/');
    let lst: fs.Stats;
    try {
      lst = fs.lstatSync(abs);
    } catch {
      continue;
    }
    if (entry.isSymbolicLink() || lst.isSymbolicLink()) {
      // Never recurse into symlink/junction directories; record symlink entry for metadata-only hashing
      acc.push(rel);
      continue;
    }
    if (lst.isDirectory()) {
      if (NON_GIT_SKIP_DIRS.has(entry.name)) continue;
      if (/(?:^|\/)bin\/(?:Debug|Release)$/i.test(rel)) continue;
      try {
        const dirReal = fs.realpathSync.native(abs);
        if (!isRealPathInsideRoot(rootReal, dirReal)) {
          acc.push(rel);
          continue;
        }
      } catch {
        continue;
      }
      walkNonGitFiles(rootDir, rootReal, abs, acc);
    } else if (lst.isFile()) {
      acc.push(rel);
    }
  }
}

function expandExtraInputs(
  projectRoot: string,
  rootReal: string,
  extraInputs: string[]
): string[] {
  const results: string[] = [];
  for (const rawInput of extraInputs) {
    const trimmed = rawInput.trim();
    if (
      !trimmed ||
      trimmed.startsWith('/') ||
      trimmed.startsWith('\\') ||
      path.isAbsolute(trimmed) ||
      /^[A-Za-z]:/.test(trimmed) ||
      trimmed.includes('\0')
    ) {
      continue;
    }
    const cleaned = trimmed.replace(/\\/g, '/');
    if (cleaned.split('/').some((seg) => seg === '..')) continue;
    const inspected = inspectPathNoSymlinkFollow(projectRoot, rootReal, cleaned);
    if (inspected.kind === 'file' || inspected.kind === 'symlink-leaf') {
      results.push(cleaned);
    } else if (inspected.kind === 'dir') {
      walkNonGitFiles(projectRoot, rootReal, path.join(projectRoot, ...cleaned.split('/')), results);
    }
  }
  return results;
}

export interface FingerprintOptions {
  extraInputs?: string[];
  /** Disable reading/writing the OS temp-dir cross-process cache (defaults to enabled). */
  useDiskCache?: boolean;
}

/**
 * Computes a deterministic 16-hex content-tree fingerprint of the workspace.
 * - Independent of `git add` (XY codes) and `git commit` (HEAD SHA).
 * - Handles Unicode/Chinese filenames via `core.quotepath=false` + `-z`.
 * - Works identically in non-Git workspaces via deterministic directory walking.
 * - Uses a cross-process `size + mtime` cache in OS temp dir for fast repeat runs on large repos.
 */
export function computeWorkspaceFingerprint(
  projectRoot: string,
  options: FingerprintOptions = {}
): string {
  const useDiskCache = options.useDiskCache !== false;
  const cachePath = getFingerprintCachePath(projectRoot);
  const existingCache = useDiskCache ? loadDiskCache(cachePath) : {};
  const nextCache: Record<string, CachedFileHash> = {};
  let cacheDirty = false;

  let rootReal = path.resolve(projectRoot);
  try {
    rootReal = fs.realpathSync.native(rootReal);
  } catch {
    // Keep resolved root
  }

  const gitFiles = listFilesViaGit(projectRoot);
  const candidates = new Set<string>();

  if (gitFiles !== null) {
    for (const f of gitFiles) candidates.add(f);
  } else {
    const walked: string[] = [];
    walkNonGitFiles(projectRoot, rootReal, projectRoot, walked);
    for (const f of walked) candidates.add(f);
  }

  for (const mandatory of [
    'specrule/config.yaml',
    'specrule/specs',
    'specrule/.stores',
    'specrule/stores.lock'
  ]) {
    for (const f of expandExtraInputs(projectRoot, rootReal, [mandatory])) {
      candidates.add(f);
    }
  }

  if (options.extraInputs && options.extraInputs.length > 0) {
    for (const f of expandExtraInputs(projectRoot, rootReal, options.extraInputs)) {
      candidates.add(f);
    }
  }

  const sortedPaths = Array.from(candidates)
    .filter(
      (rel) =>
        !EXCLUDED_CHANGE_DIR_REGEX.test(rel) &&
        !EXCLUDED_SPECRULE_INTERNALS.test(rel)
    )
    .sort();

  const treeHash = crypto.createHash('sha256');
  // Strictly per-call, in-memory ancestor directory memoization (never caches leaf files, never persisted)
  const ancestorDirCache = new Map<string, AncestorDirCacheEntry>();
  for (const rel of sortedPaths) {
    try {
      const inspected = inspectPathNoSymlinkFollow(projectRoot, rootReal, rel, ancestorDirCache);
      // Inside `specrule/.stores/`, ignore non-markdown cache noise (e.g. extra.txt) so cache metadata
      // never pollutes `codeFingerprint`, while STILL hashing `.md` store specs AND any symlink/junction!
      if (
        /^specrule\/\.stores\//i.test(rel) &&
        !/\.md$/i.test(rel) &&
        (inspected.kind === 'file' || inspected.kind === 'missing')
      ) {
        continue;
      }
      if (inspected.kind === 'missing') {
        treeHash.update(`D:${rel}\0`);
      } else if (inspected.kind === 'symlink-leaf') {
        treeHash.update(`L:${rel}:${inspected.linkTarget}\0`);
      } else if (
        inspected.kind === 'symlink-ancestor' ||
        inspected.kind === 'outside' ||
        inspected.kind === 'dir'
      ) {
        // Never hash files behind a symlink/junction directory (keeps empty <-> non-empty outside dirs identical!)
      } else {
        const { digest, hit } = hashFileWithCache(
          rel,
          inspected.absPath,
          inspected.lstat,
          existingCache,
          nextCache
        );
        if (!hit) cacheDirty = true;
        treeHash.update(`F:${rel}:${digest}\0`);
      }
    } catch {
      treeHash.update(`E:${rel}\0`);
    }
  }

  if (useDiskCache) {
    const oldKeys = Object.keys(existingCache).length;
    const newKeys = Object.keys(nextCache).length;
    if (cacheDirty || oldKeys !== newKeys) {
      saveDiskCache(cachePath, nextCache);
    }
  }

  return treeHash.digest('hex').slice(0, 16);
}

/**
 * Computes a deterministic 16-hex fingerprint of a change's specification & planning artifacts
 * (`proposal.md`, `design.md`, and `specs/**\/*.md`), excluding `tasks.md`, `evidence.md`, and
 * `.specrule.yaml`. Bound to `review` verdicts so editing change specs after review invalidates
 * review without falsely staling code `verify` evidence.
 */
export function computeArtifactsFingerprint(
  projectRoot: string,
  changeId: string
): string {
  const hash = crypto.createHash('sha256');
  let projectRootReal = path.resolve(projectRoot);
  try {
    projectRootReal = fs.realpathSync.native(projectRootReal);
  } catch {
    // Keep resolved root
  }
  const changeRel = `specrule/changes/${changeId}`;
  const changeInspected = inspectPathNoSymlinkFollow(projectRoot, projectRootReal, changeRel);
  if (changeInspected.kind === 'missing') {
    return hash.update(`MISSING:${changeId}`).digest('hex').slice(0, 16);
  }
  if (changeInspected.kind === 'symlink-ancestor') {
    return hash
      .update(`L:${changeInspected.linkRel}:${changeInspected.linkTarget}`)
      .digest('hex')
      .slice(0, 16);
  }
  if (changeInspected.kind === 'symlink-leaf') {
    return hash
      .update(`L:${changeRel}:${changeInspected.linkTarget}`)
      .digest('hex')
      .slice(0, 16);
  }
  if (changeInspected.kind !== 'dir') {
    return hash.update(`OUTSIDE:${changeId}`).digest('hex').slice(0, 16);
  }

  const changeDir = path.join(projectRoot, 'specrule', 'changes', changeId);
  let changeDirReal = path.resolve(changeDir);
  try {
    changeDirReal = fs.realpathSync.native(changeDirReal);
  } catch {
    // Keep resolved path
  }
  const files: string[] = [];
  for (const topFile of ['proposal.md', 'design.md', 'spec.md']) {
    const inspected = inspectPathNoSymlinkFollow(changeDir, changeDirReal, topFile);
    if (inspected.kind === 'file') {
      files.push(topFile);
    }
  }
  const specsDir = path.join(changeDir, 'specs');
  const specsInspected = inspectPathNoSymlinkFollow(changeDir, changeDirReal, 'specs');
  if (specsInspected.kind === 'dir') {
    const walkedSpecs: string[] = [];
    walkNonGitFiles(changeDir, changeDirReal, specsDir, walkedSpecs);
    for (const rel of walkedSpecs) {
      if (rel.toLowerCase().endsWith('.md')) files.push(rel);
    }
  }

  for (const rel of files.sort()) {
    try {
      const inspected = inspectPathNoSymlinkFollow(changeDir, changeDirReal, rel);
      if (inspected.kind === 'symlink-leaf') {
        hash.update(`L:${rel}:${inspected.linkTarget}\0`);
        continue;
      }
      if (inspected.kind !== 'file') continue;
      const normalized = fs.readFileSync(inspected.absPath, 'utf8').replace(/\r\n/g, '\n');
      const digest = crypto.createHash('sha256').update(normalized).digest('hex');
      hash.update(`A:${rel}:${digest}\0`);
    } catch {
      hash.update(`E:${rel}\0`);
    }
  }

  return hash.digest('hex').slice(0, 16);
}

/**
 * Computes a concise snapshot of tasks.md checkbox state for auditability.
 */
export function computeTasksSnapshot(tasksMarkdown: string): string {
  const checkboxes = tasksMarkdown.match(/^\s*[-*]\s+\[[ xX]\]/gm) ?? [];
  const done = checkboxes.filter((line) => /\[[xX]\]/.test(line)).length;
  const digest = crypto
    .createHash('sha256')
    .update(tasksMarkdown.replace(/\r\n/g, '\n'))
    .digest('hex')
    .slice(0, 8);
  return `${done}/${checkboxes.length}:${digest}`;
}
