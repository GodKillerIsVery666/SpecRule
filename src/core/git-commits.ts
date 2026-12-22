import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import type { MergedCommitRecord } from '../types.js';
import type { ResolvedBaselineDiffRange } from './git-commits-anchor.js';
import { toPosixPath } from './paths.js';

export {
  captureChangeBaselineAnchor,
  deleteChangeBaselineAnchor,
  getAnchorRefName,
  reanchorChangeBaseline,
  resolveChangeBaselineDiffRange,
  resolveVerifiedBaselineDiffRange
} from './git-commits-anchor.js';
export type {
  ReanchorBaselineResult,
  ResolvedBaselineDiffRange
} from './git-commits-anchor.js';

const COMMIT_SHA_REGEX = /^[0-9a-f]{7,64}$/i;
const IS_CASE_INSENSITIVE_OS = process.platform === 'win32' || process.platform === 'darwin';
export const GIT_EMPTY_TREE_SHA = '4b825dc642cb6eb9a060e54bf8d69288fbee4904';
export const MAX_MERGED_COMMITS = 50;
export const MAX_MERGED_COMMIT_FILES = 200;

export interface GitProjectContext {
  isGit: boolean;
  hasHead: boolean;
  /** Resolved HEAD commit SHA when `hasHead` is true (avoids redundant `git rev-parse HEAD` spawns). */
  headSha?: string;
  /** Resolved HEAD^{tree} SHA when `hasHead` is true (avoids redundant `git rev-parse HEAD^{tree}` spawns). */
  headTree?: string;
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
  // Single git spawn resolves worktree membership, top-level, prefix, HEAD commit SHA, and HEAD^{tree} together.
  // On unborn repos (no commits yet), git still prints the first 3 lines before failing on HEAD^{commit}.
  const res = spawnSync(
    'git',
    [
      'rev-parse',
      '--is-inside-work-tree',
      '--show-toplevel',
      '--show-prefix',
      'HEAD^{commit}',
      'HEAD^{tree}'
    ],
    {
      cwd: projectRoot,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore']
    }
  );
  if (!res.stdout) {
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

  const candidateHead = (lines[3] ?? '').trim().toLowerCase();
  const candidateTree = (lines[4] ?? '').trim().toLowerCase();
  const hasHead = res.status === 0 && COMMIT_SHA_REGEX.test(candidateHead);
  const headTree = hasHead && COMMIT_SHA_REGEX.test(candidateTree) ? candidateTree : undefined;

  return {
    isGit: true,
    hasHead,
    ...(hasHead ? { headSha: candidateHead } : {}),
    ...(headTree ? { headTree } : {}),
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

export function checkGitAncestor(cwd: string, ancestorSha: string, descendantRef: string): AncestorCheckStatus {
  const res = spawnSync('git', ['merge-base', '--is-ancestor', ancestorSha, descendantRef], {
    cwd,
    stdio: 'ignore'
  });
  if (res.status === 0) return 'ancestor';
  if (res.status === 1) return 'not-ancestor';
  return 'missing-object';
}

export function resolveGitRevSha(cwd: string, rev: string): string | null {
  const res = spawnSync('git', ['rev-parse', '--verify', '--quiet', rev], {
    cwd,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'ignore']
  });
  if (res.status !== 0) return null;
  const sha = (res.stdout ?? '').trim();
  return isValidCommitSha(sha) ? normalizeCommitSha(sha) : null;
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

export function resolvePostMergeDirectDiffRange(
  projectRoot: string,
  validMergedCommits: readonly MergedCommitRecord[]
): string[] | null {
  if (validMergedCommits.length === 0) return null;
  const headSha = resolveGitRevSha(projectRoot, 'HEAD');
  if (!headSha) return null;
  // Find the latest merged commit along HEAD ancestry (a mergeSha that is NOT a proper ancestor of any other mergeSha)
  let latest: string | null = null;
  for (const mc of validMergedCommits) {
    const ms = normalizeCommitSha(mc.mergeSha);
    if (ms === headSha) return null; // HEAD is already at a recorded merge commit -> zero post-merge direct commits
    if (!latest) {
      latest = ms;
    } else if (checkGitAncestor(projectRoot, latest, ms) === 'ancestor') {
      latest = ms;
    }
  }
  if (!latest || latest === headSha) return null;
  if (checkGitAncestor(projectRoot, latest, headSha) === 'ancestor') {
    return [`${latest}..HEAD`];
  }
  return null;
}

export interface MergedCommitDirectGapRanges {
  /** Direct commits landed on primary branch BEFORE the earliest worktree slice branched (`anchorSha..earliestBaseSha`). */
  preMergeDiffArgs: string[] | null;
  /** Direct commits landed on primary branch AFTER the latest worktree slice merged (`latestMergeSha..HEAD`). */
  postMergeDiffArgs: string[] | null;
  /** Gap ranges strictly BETWEEN consecutive slices (`prevMergeSha..nextBaseSha`) for high-risk content inspection. */
  interleavedGapRanges: string[][];
}

export function resolveMergedCommitDirectGaps(
  projectRoot: string,
  baseline: ResolvedBaselineDiffRange,
  validMergedCommits: readonly MergedCommitRecord[]
): MergedCommitDirectGapRanges {
  if (validMergedCommits.length === 0) {
    return { preMergeDiffArgs: null, postMergeDiffArgs: null, interleavedGapRanges: [] };
  }
  const postMergeDiffArgs = resolvePostMergeDirectDiffRange(projectRoot, validMergedCommits);

  // Order merged commits topologically along ancestry (earliest -> latest)
  const ordered = [...validMergedCommits].sort((a, b) => {
    const ma = normalizeCommitSha(a.mergeSha);
    const mb = normalizeCommitSha(b.mergeSha);
    if (ma === mb) return 0;
    if (checkGitAncestor(projectRoot, ma, mb) === 'ancestor') return -1;
    if (checkGitAncestor(projectRoot, mb, ma) === 'ancestor') return 1;
    return 0;
  });

  let preMergeDiffArgs: string[] | null = null;
  const earliestBase = normalizeCommitSha(ordered[0]!.baseSha);
  const anchorSha = baseline.anchorSha;
  if (anchorSha && anchorSha !== earliestBase) {
    if (anchorSha === GIT_EMPTY_TREE_SHA) {
      preMergeDiffArgs = [GIT_EMPTY_TREE_SHA, earliestBase];
    } else if (checkGitAncestor(projectRoot, anchorSha, earliestBase) === 'ancestor') {
      preMergeDiffArgs = [`${anchorSha}..${earliestBase}`];
    } else if (baseline.anchorTree) {
      preMergeDiffArgs = [baseline.anchorTree, earliestBase];
    }
  }

  const interleavedGapRanges: string[][] = [];
  for (let i = 0; i + 1 < ordered.length; i++) {
    const prevMerge = normalizeCommitSha(ordered[i]!.mergeSha);
    const nextBase = normalizeCommitSha(ordered[i + 1]!.baseSha);
    if (prevMerge !== nextBase && checkGitAncestor(projectRoot, prevMerge, nextBase) === 'ancestor') {
      interleavedGapRanges.push([`${prevMerge}..${nextBase}`]);
    }
  }

  return { preMergeDiffArgs, postMergeDiffArgs, interleavedGapRanges };
}
