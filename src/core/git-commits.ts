import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import type { MergedCommitRecord } from '../types.js';
import { toPosixPath } from './paths.js';

const COMMIT_SHA_REGEX = /^[0-9a-f]{7,64}$/i;
const IS_CASE_INSENSITIVE_OS = process.platform === 'win32' || process.platform === 'darwin';
export const MAX_MERGED_COMMITS = 50;
export const MAX_MERGED_COMMIT_FILES = 200;

export interface GitProjectContext {
  isGit: boolean;
  hasHead: boolean;
  /** Canonical absolute path to the Git working tree top-level (or resolved projectRoot if non-git). */
  repoRoot: string;
  /**
   * POSIX subdirectory prefix of `projectRoot` relative to `repoRoot`:
   * `''` at repository root, or `'packages/ledger/'` (always ends with `'/'` when non-empty).
   */
  relPrefix: string;
}

export interface GitDiffNameStatusEntry {
  status: string;
  /** Git repo-root-relative POSIX current/new path. */
  path: string;
  /** Git repo-root-relative POSIX original path (only present for R/C entries). */
  oldPath?: string;
}

export interface GitStatusEntry {
  xy: string;
  /** Git repo-root-relative POSIX current/new path. */
  path: string;
  /** Git repo-root-relative POSIX original path (only present for R/C entries). */
  oldPath?: string;
}

export function resolveGitProjectContext(projectRoot: string): GitProjectContext {
  const fallbackRoot = path.resolve(projectRoot);
  const res = spawnSync(
    'git',
    ['rev-parse', '--is-inside-work-tree', '--show-toplevel', '--show-prefix'],
    {
      cwd: projectRoot,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore']
    }
  );
  if (res.status !== 0 || !res.stdout) {
    return { isGit: false, hasHead: false, repoRoot: fallbackRoot, relPrefix: '' };
  }
  const lines = res.stdout.split(/\r?\n/);
  const inside = (lines[0] ?? '').trim() === 'true';
  const rawTop = (lines[1] ?? '').trim();
  const rawPrefix = (lines[2] ?? '').trim();
  if (!inside || !rawTop) {
    return { isGit: false, hasHead: false, repoRoot: fallbackRoot, relPrefix: '' };
  }

  let repoRoot = path.resolve(rawTop);
  try {
    repoRoot = fs.realpathSync.native(repoRoot);
  } catch {
    // Keep path.resolve(rawTop) if native realpath fails
  }

  const cleanedPrefix = toPosixPath(rawPrefix).replace(/^\/+/, '').replace(/\/+$/, '');
  const relPrefix = cleanedPrefix ? `${cleanedPrefix}/` : '';

  const headRes = spawnSync('git', ['rev-parse', '--verify', 'HEAD'], {
    cwd: projectRoot,
    stdio: 'ignore'
  });

  return {
    isGit: true,
    hasHead: headRes.status === 0,
    repoRoot,
    relPrefix
  };
}

export function isUnderDirPrefix(relPosixPath: string, dirPrefix: string): boolean {
  const clean = toPosixPath(relPosixPath).replace(/\\/g, '/').replace(/^\.\//, '').replace(/^\/+/, '');
  const cleanPrefix = toPosixPath(dirPrefix).replace(/\\/g, '/').replace(/^\.\//, '').replace(/^\/+/, '');
  if (!cleanPrefix) return true;
  const normPrefix = cleanPrefix.endsWith('/') ? cleanPrefix : `${cleanPrefix}/`;
  if (IS_CASE_INSENSITIVE_OS) {
    return clean.toLowerCase().startsWith(normPrefix.toLowerCase());
  }
  return clean.startsWith(normPrefix);
}

/**
 * Converts a Git-repo-root-relative path (`packages/ledger/src/a.ts`) into a
 * `projectRoot`-relative POSIX path (`src/a.ts`) when inside `relPrefix`.
 * Returns `null` when the path belongs to a sibling/outside package.
 *
 * IMPORTANT: Only pass paths emitted relative to Git repo root (`git diff`, `git status`).
 * NEVER pass `git ls-files` outputs (already cwd-relative) to avoid double-stripping.
 */
export function toProjectRelPath(gitRootRelPath: string, relPrefix: string): string | null {
  const clean = toPosixPath(gitRootRelPath).replace(/\\/g, '/').replace(/^\.\//, '').replace(/^\/+/, '');
  if (!clean) return null;
  const cleanPrefix = toPosixPath(relPrefix).replace(/\\/g, '/').replace(/^\.\//, '').replace(/^\/+/, '');
  if (!cleanPrefix) return clean;
  const normPrefix = cleanPrefix.endsWith('/') ? cleanPrefix : `${cleanPrefix}/`;
  const matches = IS_CASE_INSENSITIVE_OS
    ? clean.toLowerCase().startsWith(normPrefix.toLowerCase())
    : clean.startsWith(normPrefix);
  if (!matches) return null;
  const stripped = clean.slice(normPrefix.length);
  return stripped || null;
}

/**
 * Parses `git diff --name-status [-M...] -z` output.
 * Format: `STATUS\0PATH\0`, or for R/C: `Rxxx\0OLD_PATH\0NEW_PATH\0` (OLD precedes NEW).
 */
export function parseGitDiffNameStatusZ(raw: string): GitDiffNameStatusEntry[] {
  const tokens = raw.split('\0');
  const entries: GitDiffNameStatusEntry[] = [];
  for (let i = 0; i < tokens.length; i++) {
    const status = tokens[i]!;
    if (!status) continue;
    if (status.startsWith('R') || status.startsWith('C')) {
      const oldRaw = tokens[i + 1];
      const newRaw = tokens[i + 2];
      i += 2;
      if (newRaw) {
        entries.push({
          status,
          path: toPosixPath(newRaw),
          ...(oldRaw ? { oldPath: toPosixPath(oldRaw) } : {})
        });
      }
    } else {
      const fileRaw = tokens[i + 1];
      i += 1;
      if (fileRaw) {
        entries.push({ status, path: toPosixPath(fileRaw) });
      }
    }
  }
  return entries;
}

/**
 * Parses `git status --porcelain -uall -z` output.
 * Format: `XY PATH\0`, or for R/C: `XY NEW_PATH\0OLD_PATH\0` (NEW precedes OLD — opposite of `git diff -z`).
 */
export function parseGitStatusPorcelainZ(raw: string): GitStatusEntry[] {
  const tokens = raw.split('\0');
  const entries: GitStatusEntry[] = [];
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i]!;
    if (token.length < 4) continue;
    const xy = token.slice(0, 2);
    const currentRaw = token.slice(3);
    if (xy.includes('R') || xy.includes('C')) {
      const origRaw = tokens[i + 1];
      i += 1;
      if (currentRaw) {
        entries.push({
          xy,
          path: toPosixPath(currentRaw),
          ...(origRaw ? { oldPath: toPosixPath(origRaw) } : {})
        });
      }
    } else if (currentRaw) {
      entries.push({
        xy,
        path: toPosixPath(currentRaw)
      });
    }
  }
  return entries;
}

export function isValidCommitSha(value: unknown): value is string {
  return typeof value === 'string' && COMMIT_SHA_REGEX.test(value.trim());
}

export function normalizeCommitSha(sha: string): string {
  return sha.trim().toLowerCase();
}

export type AncestorCheckStatus = 'ancestor' | 'not-ancestor' | 'missing-object';

function checkGitAncestor(cwd: string, ancestorSha: string, descendantRef: string): AncestorCheckStatus {
  const res = spawnSync('git', ['merge-base', '--is-ancestor', ancestorSha, descendantRef], {
    cwd,
    stdio: 'ignore'
  });
  if (res.status === 0) return 'ancestor';
  if (res.status === 1) return 'not-ancestor';
  return 'missing-object';
}

export interface ResolvedMergedCommitsResult {
  valid: MergedCommitRecord[];
  /** Snapshot files from records whose Git objects are missing (e.g., shallow clone fallback). */
  shallowFallbackFiles: string[];
  truncated: boolean;
}

/**
 * Validates `mergedCommits` against live Git ancestry (`baseSha -> mergeSha -> HEAD`) with an upper
 * bound (`MAX_MERGED_COMMITS`) to prevent DoS and ignore rolled-back merges (`git reset`).
 * Distinguishes rolled-back non-ancestors (exit 1 -> silently skipped) from missing objects in
 * shallow clones (exit 128 -> preserves merge-time `files` snapshot for fail-closed risk checks).
 */
export function inspectMergedCommits(
  cwd: string,
  mergedCommits?: readonly MergedCommitRecord[]
): ResolvedMergedCommitsResult {
  if (!mergedCommits || mergedCommits.length === 0) {
    return { valid: [], shallowFallbackFiles: [], truncated: false };
  }
  const truncated = mergedCommits.length > MAX_MERGED_COMMITS;
  const bounded = truncated ? mergedCommits.slice(-MAX_MERGED_COMMITS) : mergedCommits;
  const valid: MergedCommitRecord[] = [];
  const fallbackFilesSet = new Set<string>();
  const seen = new Set<string>();

  for (const rec of bounded) {
    if (!rec || !isValidCommitSha(rec.baseSha) || !isValidCommitSha(rec.mergeSha)) continue;
    const baseSha = normalizeCommitSha(rec.baseSha);
    const mergeSha = normalizeCommitSha(rec.mergeSha);
    if (baseSha === mergeSha) continue;
    const key = `${baseSha}:${mergeSha}`;
    if (seen.has(key)) continue;
    seen.add(key);

    const baseToMerge = checkGitAncestor(cwd, baseSha, mergeSha);
    if (baseToMerge === 'not-ancestor') {
      continue;
    }
    if (baseToMerge === 'missing-object') {
      for (const f of rec.files ?? []) {
        if (typeof f === 'string' && f.trim() && !/(?:^|\/)specrule\//i.test(f.trim())) {
          fallbackFilesSet.add(f.trim());
        }
      }
      continue;
    }

    const mergeToHead = checkGitAncestor(cwd, mergeSha, 'HEAD');
    if (mergeToHead === 'not-ancestor') {
      // Rolled back via git reset / not reachable from current HEAD -> ignore cleanly
      continue;
    }
    if (mergeToHead === 'missing-object') {
      for (const f of rec.files ?? []) {
        if (typeof f === 'string' && f.trim() && !/(?:^|\/)specrule\//i.test(f.trim())) {
          fallbackFilesSet.add(f.trim());
        }
      }
      continue;
    }

    valid.push({
      ...rec,
      baseSha,
      mergeSha
    });
  }

  return {
    valid,
    shallowFallbackFiles: Array.from(fallbackFilesSet).sort(),
    truncated
  };
}

export function resolveValidMergedCommits(
  cwd: string,
  mergedCommits?: readonly MergedCommitRecord[]
): MergedCommitRecord[] {
  return inspectMergedCommits(cwd, mergedCommits).valid;
}
