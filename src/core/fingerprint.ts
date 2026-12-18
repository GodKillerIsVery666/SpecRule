import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const EXCLUDED_CHANGE_DIR_REGEX = /^specrule\/changes\//i;
const EXCLUDED_SPECRULE_INTERNALS =
  /^specrule\/(?:\.backup\/|\.stores\/|stores\.lock$|protocol\.json$|\.view\.html$|spec-index\.json$)/i;

const NON_GIT_SKIP_DIRS = new Set([
  '.git',
  'node_modules',
  'dist',
  '.venv',
  'venv',
  '__pycache__',
  'target',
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
  try {
    fs.mkdirSync(path.dirname(cachePath), { recursive: true });
    const tmpPath = `${cachePath}.${process.pid}.${crypto.randomBytes(3).toString('hex')}.tmp`;
    const payload: DiskFingerprintCache = { version: 2, entries };
    fs.writeFileSync(tmpPath, JSON.stringify(payload), 'utf8');
    fs.renameSync(tmpPath, cachePath);
  } catch {
    // Best-effort cache persistence; never fail fingerprinting on temp-dir error
  }
}

const RACY_MTIME_WINDOW_MS = 1500;

function hashFileWithCache(
  relPath: string,
  absPath: string,
  cache: Record<string, CachedFileHash>,
  nextCache: Record<string, CachedFileHash>
): { digest: string; hit: boolean } {
  const stat = fs.statSync(absPath, { bigint: true });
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

function walkNonGitFiles(rootDir: string, currentDir: string, acc: string[]): void {
  const entries = fs.readdirSync(currentDir, { withFileTypes: true });
  for (const entry of entries) {
    if (entry.isDirectory()) {
      if (NON_GIT_SKIP_DIRS.has(entry.name)) continue;
      walkNonGitFiles(rootDir, path.join(currentDir, entry.name), acc);
    } else if (entry.isFile()) {
      const rel = path
        .relative(rootDir, path.join(currentDir, entry.name))
        .split(path.sep)
        .join('/');
      acc.push(rel);
    }
  }
}

function expandExtraInputs(projectRoot: string, extraInputs: string[]): string[] {
  const results: string[] = [];
  for (const rawInput of extraInputs) {
    const cleaned = rawInput.trim().replace(/\\/g, '/').replace(/^\/+/, '');
    if (!cleaned || cleaned.includes('..')) continue;
    const abs = path.join(projectRoot, cleaned);
    if (!fs.existsSync(abs)) continue;
    const stat = fs.statSync(abs);
    if (stat.isFile()) {
      results.push(cleaned);
    } else if (stat.isDirectory()) {
      walkNonGitFiles(projectRoot, abs, results);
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

  const gitFiles = listFilesViaGit(projectRoot);
  const candidates = new Set<string>();

  if (gitFiles !== null) {
    for (const f of gitFiles) candidates.add(f);
  } else {
    const walked: string[] = [];
    walkNonGitFiles(projectRoot, projectRoot, walked);
    for (const f of walked) candidates.add(f);
  }

  for (const mandatory of ['specrule/config.yaml', 'specrule/specs']) {
    for (const f of expandExtraInputs(projectRoot, [mandatory])) {
      candidates.add(f);
    }
  }

  if (options.extraInputs && options.extraInputs.length > 0) {
    for (const f of expandExtraInputs(projectRoot, options.extraInputs)) {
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
  for (const rel of sortedPaths) {
    const abs = path.join(projectRoot, rel);
    if (!fs.existsSync(abs)) {
      treeHash.update(`D:${rel}\0`);
      continue;
    }
    try {
      const { digest, hit } = hashFileWithCache(rel, abs, existingCache, nextCache);
      if (!hit) cacheDirty = true;
      treeHash.update(`F:${rel}:${digest}\0`);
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
  const changeDir = path.join(projectRoot, 'specrule', 'changes', changeId);
  const hash = crypto.createHash('sha256');
  if (!fs.existsSync(changeDir)) {
    return hash.update(`MISSING:${changeId}`).digest('hex').slice(0, 16);
  }

  const files: string[] = [];
  for (const topFile of ['proposal.md', 'design.md', 'spec.md']) {
    if (fs.existsSync(path.join(changeDir, topFile))) {
      files.push(topFile);
    }
  }
  const specsDir = path.join(changeDir, 'specs');
  if (fs.existsSync(specsDir)) {
    const walkedSpecs: string[] = [];
    walkNonGitFiles(changeDir, specsDir, walkedSpecs);
    for (const rel of walkedSpecs) {
      if (rel.toLowerCase().endsWith('.md')) files.push(rel);
    }
  }

  for (const rel of files.sort()) {
    const abs = path.join(changeDir, ...rel.split('/'));
    try {
      const normalized = fs.readFileSync(abs, 'utf8').replace(/\r\n/g, '\n');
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
