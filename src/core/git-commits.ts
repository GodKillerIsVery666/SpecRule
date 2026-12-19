import { spawnSync } from 'node:child_process';
import type { MergedCommitRecord } from '../types.js';

const COMMIT_SHA_REGEX = /^[0-9a-f]{7,64}$/i;
export const MAX_MERGED_COMMITS = 50;
export const MAX_MERGED_COMMIT_FILES = 200;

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
        if (typeof f === 'string' && f.trim() && !/^specrule\//i.test(f.trim())) {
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
        if (typeof f === 'string' && f.trim() && !/^specrule\//i.test(f.trim())) {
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
