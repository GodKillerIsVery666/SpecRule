import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import YAML from 'yaml';
import { listActiveChangeIds, listArchivedChangeIds } from '../change-manager.js';
import { CHANGE_META_FILE, getArchiveDir, getChangeDir, getChangesDir } from '../paths.js';
import { parseGitWorktreeListPorcelain } from '../red-receipt.js';
import { readChangeMetadata } from '../validator.js';
import { isSamePathOs, localBranchExists, resolveGitDir, resolveGitTopLevel } from './git-ops.js';
import { isSafeBranchRef } from './globs-slices.js';
import { listChangeWorktrees } from './lifecycle.js';

export function canonicalPathSafe(p: string): string {
  const resolved = path.resolve(p);
  try {
    return fs.realpathSync.native(resolved);
  } catch {
    return resolved;
  }
}

export function isPathInsideDir(targetPath: string, baseDir: string): boolean {
  const t = canonicalPathSafe(targetPath);
  const b = canonicalPathSafe(baseDir);
  const cmpT = process.platform === 'win32' || process.platform === 'darwin' ? t.toLowerCase() : t;
  const cmpB = process.platform === 'win32' || process.platform === 'darwin' ? b.toLowerCase() : b;
  if (cmpT === cmpB) return true;
  return cmpB.endsWith(path.sep) ? cmpT.startsWith(cmpB) : cmpT.startsWith(cmpB + path.sep);
}

export function resolveMetaWorktreePath(repoRoot: string, rawPath?: string | null): string | null {
  const trimmed = (rawPath ?? '').trim();
  if (!trimmed || trimmed === '.' || trimmed === './') return null;
  return path.resolve(repoRoot, trimmed);
}

export function isCommitMergedIntoHead(repoRoot: string, refOrSha: string): boolean {
  const res = spawnSync('git', ['merge-base', '--is-ancestor', refOrSha, 'HEAD'], {
    cwd: repoRoot,
    stdio: 'ignore'
  });
  return res.status === 0;
}

export function isBranchMergedIntoHead(repoRoot: string, branch: string): boolean {
  if (!isSafeBranchRef(branch) || !localBranchExists(repoRoot, branch)) return true;
  return isCommitMergedIntoHead(repoRoot, branch);
}

export interface WorktreeAdminMarker {
  changeId?: string;
  slice?: string;
  branch?: string;
  primaryRepoRoot?: string;
  worktree?: string;
}

export function readWorktreeAdminMarker(worktreePath: string): WorktreeAdminMarker | null {
  if (!worktreePath || !fs.existsSync(worktreePath)) return null;
  try {
    let gitDir: string | null = null;
    const dotGitPath = path.join(worktreePath, '.git');
    try {
      const st = fs.lstatSync(dotGitPath);
      if (st.isFile()) {
        const raw = fs.readFileSync(dotGitPath, 'utf8');
        const m = raw.match(/^gitdir:\s*(.+)$/m);
        if (m?.[1]) {
          gitDir = path.resolve(worktreePath, m[1].trim());
        }
      } else if (st.isDirectory()) {
        gitDir = dotGitPath;
      }
    } catch {
      // Fall back to git rev-parse
    }
    if (!gitDir) {
      gitDir = resolveGitDir(worktreePath);
    }
    const markerPath = path.join(gitDir, 'specrule-slice.json');
    if (!fs.existsSync(markerPath)) return null;
    const parsed = JSON.parse(fs.readFileSync(markerPath, 'utf8')) as WorktreeAdminMarker;
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

export interface ChangeOwnershipIndex {
  foreignChangeIds: Set<string>;
  foreignBranches: Set<string>;
}

export function buildChangeOwnershipIndex(projectRoot: string, changeId: string): ChangeOwnershipIndex {
  const foreignChangeIds = new Set<string>();
  const foreignBranches = new Set<string>();
  const changesDir = getChangesDir(projectRoot);
  if (!fs.existsSync(changesDir)) {
    return { foreignChangeIds, foreignBranches };
  }

  for (const entry of fs.readdirSync(changesDir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    if (entry.name === 'archive' || entry.name === 'abandoned') {
      const subDir = path.join(changesDir, entry.name);
      try {
        for (const sub of fs.readdirSync(subDir, { withFileTypes: true })) {
          if (!sub.isDirectory()) continue;
          const subAbs = path.join(subDir, sub.name);
          // Read true authoritative `id` from `.specrule.yaml` or `abandoned.json` first so
          // duplicate-archive suffixes like `archive/2026-12-21-chg-a-2` (with `id: chg-a`) NEVER
          // falsely register as a foreign change `chg-a-2` blocking `chg-a`'s own slice `"2"`!
          let resolvedId: string | null = null;
          const metaPath = path.join(subAbs, CHANGE_META_FILE);
          if (fs.existsSync(metaPath)) {
            try {
              const parsed = YAML.parse(fs.readFileSync(metaPath, 'utf8')) as { id?: unknown };
              if (typeof parsed?.id === 'string' && parsed.id.trim()) {
                resolvedId = parsed.id.trim();
              }
            } catch {
              // Fall back below
            }
          }
          if (!resolvedId) {
            const abPath = path.join(subAbs, 'abandoned.json');
            if (fs.existsSync(abPath)) {
              try {
                const parsed = JSON.parse(fs.readFileSync(abPath, 'utf8')) as { changeId?: unknown };
                if (typeof parsed?.changeId === 'string' && parsed.changeId.trim()) {
                  resolvedId = parsed.changeId.trim();
                }
              } catch {
                // Fall back below
              }
            }
          }
          if (resolvedId) {
            if (resolvedId !== changeId) foreignChangeIds.add(resolvedId);
          } else {
            const stripped = sub.name.replace(/^\d{4}-\d{2}-\d{2}-/, '').replace(/-\d+$/, '');
            if (stripped && stripped !== changeId) foreignChangeIds.add(stripped);
            const rawStripped = sub.name.replace(/^\d{4}-\d{2}-\d{2}-/, '');
            if (rawStripped && rawStripped !== changeId) foreignChangeIds.add(rawStripped);
          }
        }
      } catch {
        // Ignore unreadable subdir
      }
      continue;
    }
    if (entry.name === changeId) continue;
    foreignChangeIds.add(entry.name);
    try {
      const otherMeta = readChangeMetadata(getChangeDir(projectRoot, entry.name), entry.name);
      if (otherMeta.branch) foreignBranches.add(otherMeta.branch);
      if (otherMeta.worktreeSlices) {
        for (const rec of Object.values(otherMeta.worktreeSlices)) {
          if (rec.branch) foreignBranches.add(rec.branch);
        }
      }
    } catch {
      // Ignore unreadable foreign metadata
    }
  }
  return { foreignChangeIds, foreignBranches };
}

/**
 * Authoritatively determines whether a `specrule/<...>` branch/worktree belongs to `changeId`
 * (preventing prefix collisions where independent change `chg-a-2` matches `specrule/chg-a-`!).
 */
export function isBranchOwnedByChange(
  branch: string,
  worktreePath: string | null,
  changeId: string,
  ownership: ChangeOwnershipIndex
): boolean {
  // 1. Authoritative private git-admin marker inside existing linked worktree
  if (worktreePath && fs.existsSync(worktreePath)) {
    const marker = readWorktreeAdminMarker(worktreePath);
    if (marker?.changeId) {
      return marker.changeId === changeId;
    }
  }
  // 2. Claimed explicitly by another active change's metadata
  if (ownership.foreignBranches.has(branch)) {
    return false;
  }
  const exactBranch = `specrule/${changeId}`;
  if (branch === exactBranch) {
    return true;
  }
  const slicePrefix = `specrule/${changeId}-`;
  if (!branch.startsWith(slicePrefix)) {
    return false;
  }
  // 3. Longest-prefix disambiguation against all known foreign active/archived/abandoned change IDs
  const rest = branch.slice('specrule/'.length);
  if (ownership.foreignChangeIds.has(rest)) {
    return false;
  }
  for (const otherId of ownership.foreignChangeIds) {
    if (otherId.length > changeId.length && (rest === otherId || rest.startsWith(`${otherId}-`))) {
      return false;
    }
  }
  return true;
}

export function getBranchHeadSha(repoRoot: string, branch: string): string | undefined {
  if (!isSafeBranchRef(branch)) return undefined;
  const res = spawnSync('git', ['rev-parse', `refs/heads/${branch}`], {
    cwd: repoRoot,
    encoding: 'utf8'
  });
  if (res.status !== 0) return undefined;
  const sha = (res.stdout ?? '').trim();
  return /^[0-9a-f]{7,40}$/i.test(sha) ? sha : undefined;
}

export function listLocalBranchesByPrefix(repoRoot: string, prefix: string): string[] {
  const res = spawnSync(
    'git',
    ['for-each-ref', '--format=%(refname:short)', `refs/heads/${prefix}*`],
    {
      cwd: repoRoot,
      encoding: 'utf8'
    }
  );
  if (res.status !== 0) return [];
  return (res.stdout ?? '')
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter(Boolean);
}

export function findWorktreeCheckingOutBranch(repoRoot: string, branch: string): string | null {
  const findLive = () => {
    const entries = listChangeWorktrees(repoRoot, { skipDirtyCheck: true });
    return entries.find((wt) => wt.branch === branch) ?? null;
  };
  let match = findLive();
  if (!match) return null;
  if (!fs.existsSync(match.worktreePath)) {
    // Prune stale manually-deleted worktree registration so branch cleanup never deadlocks!
    spawnSync('git', ['worktree', 'prune'], { cwd: repoRoot, stdio: 'ignore' });
    match = findLive();
    if (!match || !fs.existsSync(match.worktreePath)) return null;
  }
  return match.worktreePath;
}

/**
 * Checks whether `projectRoot` (or current process cwd) is inside a linked worktree
 * belonging to `changeId` (handling detached HEAD and preventing prefix collisions like `chg-a` vs `chg-a-2`).
 */
export function isCurrentProjectInsideChangeWorktree(
  projectRoot: string,
  changeId: string
): { branch: string; worktreePath: string } | null {
  const checkDir = (dir: string): { branch: string; worktreePath: string } | null => {
    const res = spawnSync(
      'git',
      ['rev-parse', '--is-inside-work-tree', '--git-dir', '--git-common-dir', '--show-toplevel', '--abbrev-ref', 'HEAD'],
      { cwd: dir, encoding: 'utf8' }
    );
    if (res.status !== 0) return null;
    const lines = (res.stdout ?? '').split(/\r?\n/).map((l) => l.trim());
    if (lines[0] !== 'true') return null;
    const gitDir = canonicalPathSafe(path.resolve(dir, lines[1] ?? ''));
    const commonDir = canonicalPathSafe(path.resolve(dir, lines[2] ?? ''));
    const toplevel = canonicalPathSafe(lines[3] ?? dir);
    const curBranch = lines[4] ?? '';
    const sameDir =
      process.platform === 'win32' || process.platform === 'darwin'
        ? gitDir.toLowerCase() === commonDir.toLowerCase()
        : gitDir === commonDir;
    if (sameDir) return null; // Primary repo worktree -> allowed

    // 1. Authoritative private admin marker inside linked worktree's gitdir (works on detached HEAD & defeats prefix collision!)
    const markerPath = path.join(gitDir, 'specrule-slice.json');
    if (fs.existsSync(markerPath)) {
      try {
        const parsed = JSON.parse(fs.readFileSync(markerPath, 'utf8')) as WorktreeAdminMarker;
        if (parsed.changeId) {
          if (parsed.changeId === changeId) {
            return { branch: parsed.branch || curBranch || `specrule/${changeId}`, worktreePath: toplevel };
          }
          return null; // Authoritatively belongs to a different change!
        }
      } catch {
        // Ignore malformed marker
      }
    }

    // 2. Fallback to branch name disambiguated against primary repo's known foreign change IDs
    const primaryRoot = path.dirname(commonDir);
    const ownership = buildChangeOwnershipIndex(primaryRoot, changeId);
    if (curBranch && isBranchOwnedByChange(curBranch, toplevel, changeId, ownership)) {
      return { branch: curBranch, worktreePath: toplevel };
    }
    return null;
  };

  return checkDir(projectRoot) ?? checkDir(process.cwd());
}
