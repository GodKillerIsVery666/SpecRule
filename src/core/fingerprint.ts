import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import YAML from 'yaml';

const EXCLUDED_CHANGE_ARTIFACT_REGEX =
  /^specrule\/changes\/[^/]+\/(?:evidence\.md|tasks\.md)$/i;
const CHANGE_META_PATH_REGEX =
  /^specrule\/changes\/[^/]+\/\.specrule\.yaml$/i;
const EXCLUDED_SPECRULE_INTERNALS =
  /^specrule\/(?:\.backup\/|protocol\.json$)/i;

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
  mtimeMs: number;
  sha256: string;
}

const fileHashCache = new Map<string, CachedFileHash>();

function hashFileWithCache(absPath: string): string {
  const stat = fs.statSync(absPath);
  if (!stat.isFile()) {
    return `NONFILE:${stat.size}`;
  }
  const cached = fileHashCache.get(absPath);
  if (cached && cached.size === stat.size && cached.mtimeMs === stat.mtimeMs) {
    return cached.sha256;
  }
  const digest = crypto
    .createHash('sha256')
    .update(fs.readFileSync(absPath))
    .digest('hex');
  fileHashCache.set(absPath, {
    size: stat.size,
    mtimeMs: stat.mtimeMs,
    sha256: digest
  });
  return digest;
}

function hashStableChangeMeta(absPath: string): string {
  try {
    const raw = fs.readFileSync(absPath, 'utf8');
    const parsed = (YAML.parse(raw) ?? {}) as Record<string, unknown>;
    const stable = {
      id: parsed.id ?? '',
      title: parsed.title ?? '',
      mode: parsed.mode ?? 'full',
      branch: parsed.branch ?? '',
      worktree: parsed.worktree ?? ''
    };
    return crypto
      .createHash('sha256')
      .update(JSON.stringify(stable))
      .digest('hex');
  } catch {
    return hashFileWithCache(absPath);
  }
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
    .map((entry) => entry.trim().replace(/\\/g, '/'))
    .filter(Boolean);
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
}

/**
 * Computes a deterministic 16-hex content-tree fingerprint of the workspace.
 * - Independent of `git add` (XY codes) and `git commit` (HEAD SHA).
 * - Handles Unicode/Chinese filenames via `core.quotepath=false` + `-z`.
 * - Works identically in non-Git workspaces via deterministic directory walking.
 * - Includes `specrule/specs/**`, `specrule/config.yaml`, delta specs, and optional `verification.inputs`.
 * - Excludes `tasks.md` and `evidence.md` (and volatile metadata fields in `.specrule.yaml`)
 *   so checking off tasks or recording review logs does not falsely mark verified code stale.
 */
export function computeWorkspaceFingerprint(
  projectRoot: string,
  options: FingerprintOptions = {}
): string {
  const gitFiles = listFilesViaGit(projectRoot);
  const candidates = new Set<string>();

  if (gitFiles !== null) {
    for (const f of gitFiles) candidates.add(f);
  } else {
    const walked: string[] = [];
    walkNonGitFiles(projectRoot, projectRoot, walked);
    for (const f of walked) candidates.add(f);
  }

  // Always ensure living specs & config.yaml are included even if gitignored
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
        !EXCLUDED_CHANGE_ARTIFACT_REGEX.test(rel) &&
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
      const digest = CHANGE_META_PATH_REGEX.test(rel)
        ? hashStableChangeMeta(abs)
        : hashFileWithCache(abs);
      treeHash.update(`F:${rel}:${digest}\0`);
    } catch {
      treeHash.update(`E:${rel}\0`);
    }
  }

  return treeHash.digest('hex').slice(0, 16);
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
