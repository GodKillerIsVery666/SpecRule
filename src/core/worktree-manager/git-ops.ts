import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import type { ChangeMetadata, MergedCommitRecord, WorktreeSliceRecord } from '../../types.js';
import { SpecRuleError } from '../errors.js';
import {
  MAX_MERGED_COMMIT_FILES,
  MAX_MERGED_COMMITS,
  normalizeCommitSha,
  parseGitStatusPorcelainZ
} from '../git-commits.js';
import { toPosixPath } from '../paths.js';
import { parseGitWorktreeListPorcelain } from '../red-receipt.js';
import { isSafeBranchRef } from './globs-slices.js';
import { canonicalPathSafe, isPathInsideDir } from './ownership.js';

export function resolveGitTopLevel(cwd: string): string {
  const res = spawnSync('git', ['rev-parse', '--show-toplevel'], {
    cwd,
    encoding: 'utf8'
  });
  if (res.status !== 0 || !res.stdout.trim()) {
    throw new SpecRuleError(
      'WORKTREE_ERROR',
      'Git repository not detected. `specrule worktree` requires a Git repository with at least one commit.'
    );
  }
  return path.resolve(res.stdout.trim());
}

export function resolveGitDir(cwd: string): string {
  const res = spawnSync('git', ['rev-parse', '--git-dir'], {
    cwd,
    encoding: 'utf8'
  });
  if (res.status !== 0 || !res.stdout.trim()) {
    throw new SpecRuleError('WORKTREE_ERROR', 'Failed to resolve Git metadata directory.');
  }
  return path.resolve(cwd, res.stdout.trim());
}

export function getHeadSha(cwd: string): string | undefined {
  const res = spawnSync('git', ['rev-parse', 'HEAD'], {
    cwd,
    encoding: 'utf8'
  });
  if (res.status !== 0) return undefined;
  const sha = (res.stdout ?? '').trim();
  return /^[0-9a-f]{7,40}$/i.test(sha) ? sha : undefined;
}

export function localBranchExists(repoRoot: string, branch: string): boolean {
  if (!isSafeBranchRef(branch)) return false;
  const res = spawnSync('git', ['show-ref', '--verify', '--quiet', `refs/heads/${branch}`], {
    cwd: repoRoot,
    stdio: 'ignore'
  });
  return res.status === 0;
}

export function pruneDeadWorktreeSlices(
  repoRoot: string,
  slices?: Record<string, WorktreeSliceRecord>
): Record<string, WorktreeSliceRecord> | undefined {
  if (!slices) return undefined;
  const normalizedRepoRoot = path.resolve(repoRoot);
  const kept: Record<string, WorktreeSliceRecord> = {};
  for (const [key, rec] of Object.entries(slices)) {
    const trimmedWt = (rec.worktree ?? '').trim();
    const resolvedWt =
      trimmedWt && trimmedWt !== '.' && trimmedWt !== './'
        ? path.resolve(repoRoot, trimmedWt)
        : '';
    const dirExists = Boolean(
      resolvedWt && path.resolve(resolvedWt) !== normalizedRepoRoot && fs.existsSync(resolvedWt)
    );
    const branchExists = Boolean(rec.branch && localBranchExists(repoRoot, rec.branch));
    if (dirExists || branchExists) {
      kept[key] = rec;
    }
  }
  return Object.keys(kept).length > 0 ? kept : undefined;
}

export function mergeMergedCommitLists(
  a?: readonly MergedCommitRecord[],
  b?: readonly MergedCommitRecord[],
  extra?: MergedCommitRecord
): MergedCommitRecord[] | undefined {
  const combined: MergedCommitRecord[] = [];
  const seen = new Set<string>();
  const add = (rec: MergedCommitRecord | undefined) => {
    if (!rec || !rec.baseSha || !rec.mergeSha) return;
    const baseSha = normalizeCommitSha(rec.baseSha);
    const mergeSha = normalizeCommitSha(rec.mergeSha);
    if (baseSha === mergeSha) return;
    const key = `${baseSha}:${mergeSha}`;
    if (seen.has(key)) return;
    seen.add(key);
    combined.push({ ...rec, baseSha, mergeSha });
  };
  for (const r of a ?? []) add(r);
  for (const r of b ?? []) add(r);
  if (extra) add(extra);
  const bounded =
    combined.length > MAX_MERGED_COMMITS ? combined.slice(-MAX_MERGED_COMMITS) : combined;
  return bounded.length > 0 ? bounded : undefined;
}

export function collectMergeSnapshotFiles(repoRoot: string, baseSha: string, mergeSha: string): string[] {
  const res = spawnSync(
    'git',
    ['-c', 'core.quotepath=false', 'diff', '--name-only', '--no-renames', '-z', `${baseSha}..${mergeSha}`],
    {
      cwd: repoRoot,
      encoding: 'utf8'
    }
  );
  if (res.status !== 0) return [];
  const files = (res.stdout ?? '')
    .split('\0')
    .filter(Boolean)
    .map((p) => toPosixPath(p))
    .filter((p) => !/(?:^|\/)specrule\//i.test(p));
  return Array.from(new Set(files)).sort().slice(0, MAX_MERGED_COMMIT_FILES);
}

export function gitArgsWithLongPaths(args: string[]): string[] {
  return process.platform === 'win32' ? ['-c', 'core.longpaths=true', ...args] : args;
}

export const WIN_LONGPATH_OR_LOCK_ERROR_RE =
  /Filename too long|ENAMETOOLONG|unable to unlink|Permission denied|EBUSY|EACCES|failed to delete/i;

export function isSamePathOs(a: string, b: string): boolean {
  const ca = canonicalPathSafe(a);
  const cb = canonicalPathSafe(b);
  return process.platform === 'win32' || process.platform === 'darwin'
    ? ca.toLowerCase() === cb.toLowerCase()
    : ca === cb;
}

export function getExpectedWorktreeSiblingBase(repoRoot: string): string {
  return path.join(path.dirname(repoRoot), `${path.basename(repoRoot)}-worktrees`);
}

export function isSymlinkPathSync(targetPath: string): boolean {
  try {
    return fs.lstatSync(targetPath).isSymbolicLink();
  } catch {
    return false;
  }
}

export function listRegisteredGitWorktreePaths(repoRoot: string): string[] {
  const res = spawnSync(
    'git',
    gitArgsWithLongPaths(['-c', 'core.quotepath=false', 'worktree', 'list', '--porcelain']),
    { cwd: repoRoot, encoding: 'utf8' }
  );
  if (res.status !== 0) return [];
  const paths: string[] = [];
  for (const line of (res.stdout ?? '').split(/\r?\n/)) {
    if (line.startsWith('worktree ')) {
      const p = line.slice('worktree '.length).trim();
      if (p) paths.push(path.resolve(p));
    }
  }
  return paths;
}

/**
 * Removes a linked git worktree directory using per-invocation `-c core.longpaths=true` on Windows,
 * and falls back to Windows extended-length (`\\?\`) `fs.rmSync` + `git worktree prune` ONLY when:
 * 1) platform is `win32` and `git worktree remove` failed with a long-path/handle error,
 * 2) target is registered in fresh `git worktree list --porcelain` as a linked worktree (NEVER primary),
 * 3) target realpath is strictly inside `<repo>-worktrees` (case-insensitive on Windows, never equal to siblingBase),
 * 4) fresh TOCTOU `lstatSync` confirms target is a real directory and NOT a symlink/junction,
 * 5) target is clean (or `force: true`) and neither `projectRoot` nor `process.cwd()` is inside target.
 */
export function removeWorktreeDirSafely(
  repoRoot: string,
  projectRoot: string,
  worktreePath: string,
  options: { force: boolean }
): { ok: boolean; error?: string } {
  const siblingBase = getExpectedWorktreeSiblingBase(repoRoot);
  if (isSymlinkPathSync(worktreePath)) {
    return {
      ok: false,
      error: `Refusing to remove symlink/junction worktree path "${worktreePath}".`
    };
  }
  const registered = listRegisteredGitWorktreePaths(repoRoot);
  const matchedRegistered = registered.find((wtPath) => isSamePathOs(wtPath, worktreePath));
  if (!matchedRegistered || isSamePathOs(matchedRegistered, repoRoot)) {
    return {
      ok: false,
      error: `Refusing to remove unregistered or primary worktree path "${worktreePath}".`
    };
  }

  const args = options.force
    ? ['worktree', 'remove', '--force', worktreePath]
    : ['worktree', 'remove', worktreePath];
  const rmRes = spawnSync('git', gitArgsWithLongPaths(args), {
    cwd: repoRoot,
    encoding: 'utf8'
  });
  if (rmRes.status === 0) {
    return { ok: true };
  }
  const rawErr = (rmRes.stderr || rmRes.stdout || `exit ${rmRes.status}`).trim();

  if (process.platform === 'win32' && WIN_LONGPATH_OR_LOCK_ERROR_RE.test(rawErr)) {
    // Re-verify all 5 hard guards immediately before extended-path fs.rmSync (TOCTOU defense)
    try {
      const freshRegistered = listRegisteredGitWorktreePaths(repoRoot);
      const isLinked = freshRegistered.some(
        (wtPath) => isSamePathOs(wtPath, worktreePath) && !isSamePathOs(wtPath, repoRoot)
      );
      const inSiblingBase =
        isPathInsideDir(worktreePath, siblingBase) && !isSamePathOs(worktreePath, siblingBase);
      const lst = fs.lstatSync(worktreePath);
      const isRealDir = lst.isDirectory() && !lst.isSymbolicLink();
      const outsideCwd =
        !isPathInsideDir(projectRoot, worktreePath) && !isPathInsideDir(process.cwd(), worktreePath);
      const cleanOk = options.force || (() => {
        const st = getGitDirtyFilesStrict(worktreePath);
        return st.ok && st.files.length === 0;
      })();

      if (isLinked && inSiblingBase && isRealDir && outsideCwd && cleanOk) {
        const resolvedAbs = path.resolve(worktreePath);
        const extPath = resolvedAbs.startsWith('\\\\?\\') ? resolvedAbs : `\\\\?\\${resolvedAbs}`;
        fs.rmSync(extPath, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
        spawnSync('git', gitArgsWithLongPaths(['worktree', 'prune']), {
          cwd: repoRoot,
          stdio: 'ignore'
        });
        if (!fs.existsSync(worktreePath)) {
          return { ok: true };
        }
      }
    } catch {
      // Fall through to returning original git error
    }
  }

  return { ok: false, error: rawErr };
}

export function getGitDirtyFilesStrict(cwd: string): { ok: boolean; files: string[]; error?: string } {
  const res = spawnSync(
    'git',
    gitArgsWithLongPaths(['-c', 'core.quotepath=false', 'status', '--porcelain', '-uall', '-z']),
    {
      cwd,
      encoding: 'utf8'
    }
  );
  if (res.status !== 0) {
    return {
      ok: false,
      files: [],
      error: (res.stderr || res.stdout || `exit ${res.status}`).trim()
    };
  }
  const tokens = (res.stdout ?? '').split('\0');
  const files: string[] = [];
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i]!;
    if (token.length < 4) continue;
    const xy = token.slice(0, 2);
    const p1 = token.slice(3);
    if (p1) files.push(toPosixPath(p1));
    if (xy.includes('R') || xy.includes('C')) {
      const p2 = tokens[i + 1];
      if (p2) {
        files.push(toPosixPath(p2));
        i++;
      }
    }
  }
  return { ok: true, files: Array.from(new Set(files)).sort() };
}

export function getBranchCommittedDiffFilesStrict(
  cwd: string,
  baseRef: string,
  headRef = 'HEAD'
): { ok: boolean; files: string[]; error?: string } {
  const res = spawnSync(
    'git',
    [
      '-c',
      'core.quotepath=false',
      'diff',
      '--name-only',
      '--no-renames',
      '-z',
      `${baseRef}...${headRef}`
    ],
    {
      cwd,
      encoding: 'utf8'
    }
  );
  if (res.status !== 0) {
    return {
      ok: false,
      files: [],
      error: (res.stderr || res.stdout || `exit ${res.status}`).trim()
    };
  }
  const files = (res.stdout ?? '')
    .split('\0')
    .filter(Boolean)
    .map((p) => toPosixPath(p));
  return { ok: true, files: Array.from(new Set(files)).sort() };
}

export function getCurrentBranch(cwd: string): string {
  try {
    return execFileSync('git', ['rev-parse', '--abbrev-ref', 'HEAD'], {
      cwd,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore']
    }).trim();
  } catch {
    return 'HEAD';
  }
}
