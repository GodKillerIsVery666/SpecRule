import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import YAML from 'yaml';
import type { ChangeMetadata } from '../../types.js';
import { writeFileAtomically } from '../atomic-fs.js';
import { SpecRuleError } from '../errors.js';
import { resolveGitProjectContext } from '../git-commits.js';
import { CHANGE_META_FILE, getChangeDir, isValidChangeId, toPosixPath } from '../paths.js';
import { parseGitWorktreeListPorcelain } from '../red-receipt.js';
import { readChangeMetadata } from '../validator.js';
import {
  getCurrentBranch,
  getGitDirtyFilesStrict,
  getHeadSha,
  gitArgsWithLongPaths,
  isSamePathOs,
  localBranchExists,
  pruneDeadWorktreeSlices,
  removeWorktreeDirSafely,
  resolveGitTopLevel
} from './git-ops.js';
import { isSafeBranchRef, isSafeWorktreeToken } from './globs-slices.js';
import { listChangeWorktrees } from './lifecycle.js';
import {
  buildChangeOwnershipIndex,
  canonicalPathSafe,
  findWorktreeCheckingOutBranch,
  getBranchHeadSha,
  isBranchMergedIntoHead,
  isBranchOwnedByChange,
  isCommitMergedIntoHead,
  isPathInsideDir,
  listLocalBranchesByPrefix,
  readWorktreeAdminMarker,
  resolveMetaWorktreePath
} from './ownership.js';
import type {
  ActiveWorktreeInspection,
  GitWorktreeEntry,
  RemoveWorktreeResult
} from './types.js';

export function inspectChangeActiveWorktrees(
  projectRoot: string,
  changeId: string
): ActiveWorktreeInspection[] {
  const gitCtx = resolveGitProjectContext(projectRoot);
  if (!gitCtx.isGit) return [];

  const repoRoot = gitCtx.repoRoot;
  const changeDir = getChangeDir(projectRoot, changeId);
  const meta = fs.existsSync(changeDir) ? readChangeMetadata(changeDir, changeId) : null;
  const ownership = buildChangeOwnershipIndex(projectRoot, changeId);
  const gitWorktrees = listChangeWorktrees(repoRoot, { skipDirtyCheck: true });
  const wtByBranch = new Map<string, GitWorktreeEntry>();
  for (const wt of gitWorktrees) {
    if (wt.branch) wtByBranch.set(wt.branch, wt);
  }

  const seenKeys = new Set<string>();
  const rawTargets: Array<{ slice?: string; worktreePath: string | null; branch: string | null }> = [];
  const addTarget = (slice: string | undefined, worktreePath: string | null, branch: string | null) => {
    const key = `${slice ?? ''}::${branch ?? ''}::${worktreePath ? canonicalPathSafe(worktreePath).toLowerCase() : ''}`;
    if (seenKeys.has(key)) return;
    seenKeys.add(key);
    rawTargets.push({ slice, worktreePath, branch });
  };

  // 1. Metadata primary worktree / branch
  if (meta?.worktree || meta?.branch) {
    const br = meta.branch ?? null;
    const wtPath = meta.worktree ?? (br ? (wtByBranch.get(br)?.worktreePath ?? null) : null);
    const dirExists = Boolean(wtPath && fs.existsSync(wtPath));
    const branchExists = Boolean(br && localBranchExists(repoRoot, br));
    if (dirExists || branchExists) {
      addTarget(undefined, wtPath, br);
    }
  }

  // 2. Metadata pruned slices
  const prunedSlices = pruneDeadWorktreeSlices(repoRoot, meta?.worktreeSlices);
  if (prunedSlices) {
    for (const sliceName of Object.keys(prunedSlices).sort()) {
      const rec = prunedSlices[sliceName]!;
      const br = rec.branch || `specrule/${changeId}-${sliceName}`;
      const wtPath = rec.worktree || wtByBranch.get(br)?.worktreePath || null;
      addTarget(sliceName, wtPath, br);
    }
  }

  // 3. Any additional live git worktrees owned by `changeId` (incl. unregistered orphans & detached HEAD!)
  const exactBranch = `specrule/${changeId}`;
  const slicePrefix = `specrule/${changeId}-`;
  const hasMatchingTarget = (wtPath: string, br?: string) => {
    const wtCanon = canonicalPathSafe(wtPath).toLowerCase();
    return rawTargets.some(
      (t) =>
        (br && t.branch === br) ||
        (t.worktreePath && canonicalPathSafe(t.worktreePath).toLowerCase() === wtCanon)
    );
  };
  for (const wt of gitWorktrees) {
    if (wt.branch) {
      if (!isBranchOwnedByChange(wt.branch, wt.worktreePath, changeId, ownership)) continue;
      if (hasMatchingTarget(wt.worktreePath, wt.branch)) continue;
      if (wt.branch === exactBranch) {
        addTarget(undefined, wt.worktreePath, wt.branch);
      } else if (wt.branch.startsWith(slicePrefix)) {
        const derivedSlice = wt.branch.slice(slicePrefix.length);
        if (isSafeWorktreeToken(derivedSlice)) {
          addTarget(derivedSlice, wt.worktreePath, wt.branch);
        }
      }
    } else if (fs.existsSync(wt.worktreePath)) {
      // Detached HEAD worktree -> check private admin marker
      const marker = readWorktreeAdminMarker(wt.worktreePath);
      if (marker?.changeId === changeId && !hasMatchingTarget(wt.worktreePath, marker.branch)) {
        addTarget(marker.slice, wt.worktreePath, marker.branch ?? null);
      }
    }
  }

  // 4. Any orphaned local branches owned by `changeId` with no worktree dir and missing metadata
  const candidateOrphanBranches = [
    ...(localBranchExists(repoRoot, exactBranch) ? [exactBranch] : []),
    ...listLocalBranchesByPrefix(repoRoot, slicePrefix)
  ];
  for (const br of candidateOrphanBranches) {
    if (!isBranchOwnedByChange(br, null, changeId, ownership)) continue;
    if (rawTargets.some((t) => t.branch === br)) continue;
    if (br === exactBranch) {
      addTarget(undefined, null, br);
    } else if (br.startsWith(slicePrefix)) {
      const derivedSlice = br.slice(slicePrefix.length);
      if (isSafeWorktreeToken(derivedSlice)) {
        addTarget(derivedSlice, null, br);
      }
    }
  }

  const inspections: ActiveWorktreeInspection[] = [];
  for (const t of rawTargets) {
    const dirExists = Boolean(t.worktreePath && fs.existsSync(t.worktreePath));
    const branchExists = Boolean(t.branch && localBranchExists(repoRoot, t.branch));
    if (!dirExists && !branchExists) continue;

    let dirty = false;
    let dirtyCount = 0;
    if (dirExists && t.worktreePath) {
      const dirtyRes = getGitDirtyFilesStrict(t.worktreePath);
      dirty = !dirtyRes.ok || dirtyRes.files.length > 0;
      dirtyCount = dirtyRes.ok ? dirtyRes.files.length : 1;
    }

    const wtHeadSha = dirExists && t.worktreePath ? getHeadSha(t.worktreePath) : undefined;
    const branchHeadSha = branchExists && t.branch ? getBranchHeadSha(repoRoot, t.branch) : undefined;
    const branchUnmerged = branchExists && t.branch ? !isBranchMergedIntoHead(repoRoot, t.branch) : false;
    const wtHeadUnmerged = wtHeadSha ? !isCommitMergedIntoHead(repoRoot, wtHeadSha) : false;
    const unmerged = branchUnmerged || wtHeadUnmerged;
    // Prefer actual checked-out worktree HEAD SHA so detached-HEAD commits are accurately audited!
    const headSha = wtHeadSha ?? branchHeadSha;

    const isCurrentCwd = Boolean(
      dirExists &&
        t.worktreePath &&
        (isPathInsideDir(projectRoot, t.worktreePath) || isPathInsideDir(process.cwd(), t.worktreePath))
    );

    inspections.push({
      ...(t.slice ? { slice: t.slice } : {}),
      worktreePath: t.worktreePath,
      branch: t.branch,
      dirExists,
      branchExists,
      dirty,
      dirtyCount,
      unmerged,
      ...(headSha ? { headSha } : {}),
      isCurrentCwd
    });
  }
  return inspections;
}

export function removeChangeWorktree(
  projectRoot: string,
  changeId: string,
  options: { slice?: string; allSlices?: boolean; force?: boolean } = {}
): RemoveWorktreeResult {
  const slice = options.slice?.trim() || undefined;
  if (slice && !isSafeWorktreeToken(slice)) {
    throw new SpecRuleError('WORKTREE_ERROR', `Invalid worktree slice name "${slice}".`);
  }
  if (slice && options.allSlices) {
    throw new SpecRuleError(
      'WORKTREE_ERROR',
      'Cannot combine --slice and --all-slices in `specrule worktree remove`.'
    );
  }

  const repoRoot = resolveGitTopLevel(projectRoot);
  const changeDir = getChangeDir(projectRoot, changeId);
  const hasActiveChange = fs.existsSync(changeDir);
  const ownership = buildChangeOwnershipIndex(projectRoot, changeId);

  if (options.allSlices) {
    const sliceNames = new Set<string>();
    const slicePrefix = `specrule/${changeId}-`;
    if (hasActiveChange) {
      const m = readChangeMetadata(changeDir, changeId);
      const pruned = pruneDeadWorktreeSlices(repoRoot, m.worktreeSlices);
      if (pruned) {
        for (const s of Object.keys(pruned)) sliceNames.add(s);
      }
    }
    const allWts = listChangeWorktrees(repoRoot, { skipDirtyCheck: true });
    for (const wt of allWts) {
      if (wt.branch?.startsWith(slicePrefix)) {
        if (!isBranchOwnedByChange(wt.branch, wt.worktreePath, changeId, ownership)) continue;
        const s = wt.branch.slice(slicePrefix.length);
        if (isSafeWorktreeToken(s)) sliceNames.add(s);
      } else if (!wt.branch && fs.existsSync(wt.worktreePath)) {
        const marker = readWorktreeAdminMarker(wt.worktreePath);
        if (marker?.changeId === changeId && marker.slice && isSafeWorktreeToken(marker.slice)) {
          sliceNames.add(marker.slice);
        }
      }
    }
    for (const br of listLocalBranchesByPrefix(repoRoot, slicePrefix)) {
      const wtForBr = allWts.find((w) => w.branch === br)?.worktreePath ?? null;
      if (!isBranchOwnedByChange(br, wtForBr, changeId, ownership)) continue;
      const s = br.slice(slicePrefix.length);
      if (isSafeWorktreeToken(s)) sliceNames.add(s);
    }

    const sortedSlices = Array.from(sliceNames).sort();
    if (sortedSlices.length === 0) {
      if (!hasActiveChange) {
        throw new SpecRuleError('CHANGE_NOT_FOUND', `Change "${changeId}" not found.`);
      }
      return {
        changeId,
        worktreePath: null,
        branch: null,
        branchDeleted: false,
        removed: false,
        removedSlices: []
      };
    }

    // All-or-nothing pre-flight across ALL owned slices BEFORE deleting any worktree or branch!
    const activeMeta = hasActiveChange ? readChangeMetadata(changeDir, changeId) : null;
    for (const sl of sortedSlices) {
      const rec = activeMeta?.worktreeSlices?.[sl];
      const br = rec?.branch ?? `specrule/${changeId}-${sl}`;
      const wtPath =
        resolveMetaWorktreePath(repoRoot, rec?.worktree) ??
        allWts.find((w) => w.branch === br)?.worktreePath ??
        allWts.find((w) => {
          const mk = readWorktreeAdminMarker(w.worktreePath);
          return mk?.changeId === changeId && mk.slice === sl;
        })?.worktreePath ??
        null;
      if (wtPath && fs.existsSync(wtPath)) {
        if (isPathInsideDir(projectRoot, wtPath) || isPathInsideDir(process.cwd(), wtPath)) {
          throw new SpecRuleError(
            'WORKTREE_ERROR',
            `Refusing to remove slice worktree "${sl}" (${wtPath}) because current working directory is inside it.`
          );
        }
        const dirtyRes = getGitDirtyFilesStrict(wtPath);
        if (!dirtyRes.ok && !options.force) {
          throw new SpecRuleError(
            'WORKTREE_ERROR',
            `Failed to inspect slice "${sl}" worktree "${wtPath}" status: ${dirtyRes.error}. Pass --force to override.`
          );
        }
        if (dirtyRes.files.length > 0 && !options.force) {
          throw new SpecRuleError(
            'WORKTREE_ERROR',
            `Refusing to remove dirty slice "${sl}" worktree "${wtPath}" (${dirtyRes.files.length} uncommitted file(s)). Commit changes or pass --force.`
          );
        }
        const wtHead = getHeadSha(wtPath);
        const isDetachedWt = getCurrentBranch(wtPath) === 'HEAD';
        if (
          !options.force &&
          wtHead &&
          (!hasActiveChange || isDetachedWt) &&
          !isCommitMergedIntoHead(repoRoot, wtHead)
        ) {
          throw new SpecRuleError(
            'WORKTREE_ERROR',
            `Refusing to remove unmerged detached-HEAD slice "${sl}" worktree "${wtPath}" (${wtHead}) without --force.`
          );
        }
      }
      if (!hasActiveChange && !options.force && isSafeBranchRef(br) && localBranchExists(repoRoot, br)) {
        if (!isBranchMergedIntoHead(repoRoot, br)) {
          throw new SpecRuleError(
            'WORKTREE_ERROR',
            `Refusing to remove unmerged slice worktree branch "${br}" after archive/abandon without --force. Merge it first or pass --force.`
          );
        }
      }
    }

    const removedSlices: string[] = [];
    let anyRemoved = false;
    let anyBranchDeleted = false;
    for (const sl of sortedSlices) {
      const r = removeChangeWorktree(projectRoot, changeId, { slice: sl, force: options.force });
      removedSlices.push(sl);
      if (r.removed) anyRemoved = true;
      if (r.branchDeleted) anyBranchDeleted = true;
    }
    return {
      changeId,
      worktreePath: null,
      branch: null,
      branchDeleted: anyBranchDeleted,
      removed: anyRemoved,
      removedSlices
    };
  }

  let meta: ChangeMetadata | null = null;
  let worktreePath: string | null = null;
  let branch: string | null = null;

  if (hasActiveChange) {
    meta = readChangeMetadata(changeDir, changeId);
    const sliceRec = slice ? meta.worktreeSlices?.[slice] : undefined;
    worktreePath = slice
      ? resolveMetaWorktreePath(repoRoot, sliceRec?.worktree)
      : resolveMetaWorktreePath(repoRoot, meta.worktree);
    branch = slice ? (sliceRec?.branch ?? null) : (meta.branch ?? null);

    // Fallback to live Git worktree/branch strictly owned by `changeId` when metadata missed an unregistered orphan!
    const expectedBranch = slice ? `specrule/${changeId}-${slice}` : `specrule/${changeId}`;
    if (!worktreePath || !branch) {
      const allWorktrees = listChangeWorktrees(repoRoot, { skipDirtyCheck: true });
      const matchedWt =
        allWorktrees.find(
          (wt) => wt.branch === expectedBranch && isBranchOwnedByChange(wt.branch, wt.worktreePath, changeId, ownership)
        ) ??
        allWorktrees.find((wt) => {
          const mk = readWorktreeAdminMarker(wt.worktreePath);
          return mk?.changeId === changeId && (slice ? mk.slice === slice : !mk.slice);
        });
      if (!worktreePath && matchedWt) {
        worktreePath = matchedWt.worktreePath;
      }
      if (!branch && isSafeBranchRef(expectedBranch) && isBranchOwnedByChange(expectedBranch, worktreePath, changeId, ownership)) {
        if (matchedWt?.branch === expectedBranch || localBranchExists(repoRoot, expectedBranch)) {
          branch = expectedBranch;
        }
      }
    }

    if (!slice && !worktreePath && !branch) {
      const activeSlices = pruneDeadWorktreeSlices(repoRoot, meta.worktreeSlices);
      const liveSliceSet = new Set<string>(activeSlices ? Object.keys(activeSlices) : []);
      const slicePrefix = `specrule/${changeId}-`;
      for (const wt of listChangeWorktrees(repoRoot, { skipDirtyCheck: true })) {
        if (wt.branch?.startsWith(slicePrefix) && isBranchOwnedByChange(wt.branch, wt.worktreePath, changeId, ownership)) {
          const s = wt.branch.slice(slicePrefix.length);
          if (isSafeWorktreeToken(s)) liveSliceSet.add(s);
        } else if (!wt.branch && fs.existsSync(wt.worktreePath)) {
          const mk = readWorktreeAdminMarker(wt.worktreePath);
          if (mk?.changeId === changeId && mk.slice && isSafeWorktreeToken(mk.slice)) {
            liveSliceSet.add(mk.slice);
          }
        }
      }
      const liveSliceNames = Array.from(liveSliceSet).sort();
      if (liveSliceNames.length > 0) {
        throw new SpecRuleError(
          'WORKTREE_ERROR',
          `Active slice worktree(s) remain for "${changeId}": ${liveSliceNames.join(', ')}. Pass --slice <name> (e.g. \`specrule worktree remove ${changeId} --slice ${liveSliceNames[0]}\`) or --all-slices.`
        );
      }
    }
  } else {
    // Allow post-archive / post-abandon cleanup of orphaned worktrees strictly owned by `changeId`
    const expectedBranch = slice ? `specrule/${changeId}-${slice}` : `specrule/${changeId}`;
    if (!isSafeBranchRef(expectedBranch)) {
      throw new SpecRuleError('CHANGE_NOT_FOUND', `Change "${changeId}" not found.`);
    }
    const allWorktrees = listChangeWorktrees(repoRoot, { skipDirtyCheck: true });
    const matchedWt =
      allWorktrees.find(
        (wt) => wt.branch === expectedBranch && isBranchOwnedByChange(wt.branch, wt.worktreePath, changeId, ownership)
      ) ??
      allWorktrees.find((wt) => {
        const mk = readWorktreeAdminMarker(wt.worktreePath);
        return mk?.changeId === changeId && (slice ? mk.slice === slice : !mk.slice);
      });
    const hasLocalBr =
      localBranchExists(repoRoot, expectedBranch) &&
      isBranchOwnedByChange(expectedBranch, matchedWt?.worktreePath ?? null, changeId, ownership);
    if (!matchedWt && !hasLocalBr) {
      if (!slice) {
        const slicePrefix = `specrule/${changeId}-`;
        const orphanSlices = Array.from(
          new Set([
            ...allWorktrees
              .filter(
                (w) =>
                  w.branch?.startsWith(slicePrefix) &&
                  isBranchOwnedByChange(w.branch, w.worktreePath, changeId, ownership)
              )
              .map((w) => w.branch!.slice(slicePrefix.length)),
            ...allWorktrees
              .filter((w) => !w.branch && fs.existsSync(w.worktreePath))
              .map((w) => {
                const mk = readWorktreeAdminMarker(w.worktreePath);
                return mk?.changeId === changeId && mk.slice ? mk.slice : '';
              })
              .filter(Boolean),
            ...listLocalBranchesByPrefix(repoRoot, slicePrefix)
              .filter((b) =>
                isBranchOwnedByChange(b, allWorktrees.find((w) => w.branch === b)?.worktreePath ?? null, changeId, ownership)
              )
              .map((b) => b.slice(slicePrefix.length))
          ])
        )
          .filter(isSafeWorktreeToken)
          .sort();
        if (orphanSlices.length > 0) {
          throw new SpecRuleError(
            'WORKTREE_ERROR',
            `Orphaned slice worktree(s) remain for "${changeId}": ${orphanSlices.join(', ')}. Pass --slice <name> or --all-slices.`
          );
        }
      }
      throw new SpecRuleError('CHANGE_NOT_FOUND', `Change "${changeId}" not found.`);
    }
    worktreePath = matchedWt?.worktreePath ?? null;
    branch = hasLocalBr || matchedWt?.branch === expectedBranch ? expectedBranch : null;
  }

  if (worktreePath && fs.existsSync(worktreePath)) {
    if (isPathInsideDir(projectRoot, worktreePath) || isPathInsideDir(process.cwd(), worktreePath)) {
      throw new SpecRuleError(
        'WORKTREE_ERROR',
        `Refusing to remove worktree "${worktreePath}" because current working directory is inside it.`
      );
    }
  }

  // Refuse to remove unmerged branches after archive/abandon without --force, AND ALWAYS refuse
  // to destroy unmerged detached-HEAD worktree commits without --force (even for active changes,
  // since deleting a detached-HEAD worktree permanently strands commits with no branch ref!).
  if (!options.force) {
    if (
      !hasActiveChange &&
      branch &&
      isSafeBranchRef(branch) &&
      localBranchExists(repoRoot, branch) &&
      !isBranchMergedIntoHead(repoRoot, branch)
    ) {
      throw new SpecRuleError(
        'WORKTREE_ERROR',
        `Refusing to remove unmerged worktree branch "${branch}" after archive without --force. Merge it first or pass --force.`
      );
    }
    if (worktreePath && fs.existsSync(worktreePath)) {
      const wtHead = getHeadSha(worktreePath);
      const isDetachedWt = getCurrentBranch(worktreePath) === 'HEAD';
      if (wtHead && (!hasActiveChange || isDetachedWt) && !isCommitMergedIntoHead(repoRoot, wtHead)) {
        throw new SpecRuleError(
          'WORKTREE_ERROR',
          `Refusing to remove unmerged detached-HEAD worktree "${worktreePath}" (${wtHead}) without --force.`
        );
      }
    }
  }

  let removed = false;
  if (worktreePath && fs.existsSync(worktreePath)) {
    const dirtyRes = getGitDirtyFilesStrict(worktreePath);
    if (!dirtyRes.ok && !options.force) {
      throw new SpecRuleError(
        'WORKTREE_ERROR',
        `Failed to inspect worktree "${worktreePath}" status: ${dirtyRes.error}. Pass --force to override.`
      );
    }
    if (dirtyRes.files.length > 0 && !options.force) {
      throw new SpecRuleError(
        'WORKTREE_ERROR',
        `Refusing to remove dirty worktree "${worktreePath}" (${dirtyRes.files.length} uncommitted file(s)). Commit changes or pass --force.`
      );
    }

    const rmOutcome = removeWorktreeDirSafely(repoRoot, projectRoot, worktreePath, {
      force: Boolean(options.force)
    });
    if (!rmOutcome.ok) {
      throw new SpecRuleError(
        'WORKTREE_ERROR',
        `git worktree remove failed: ${rmOutcome.error}`
      );
    }
    removed = true;
  } else if (worktreePath && !fs.existsSync(worktreePath)) {
    // Worktree dir was manually deleted -> prune stale prunable git worktree admin entry so branch deletion succeeds!
    spawnSync('git', gitArgsWithLongPaths(['worktree', 'prune']), {
      cwd: repoRoot,
      stdio: 'ignore'
    });
  }

  let branchDeleted = false;
  if (branch && isSafeBranchRef(branch) && localBranchExists(repoRoot, branch)) {
    const checkedOutElsewhere = findWorktreeCheckingOutBranch(repoRoot, branch);
    if (checkedOutElsewhere) {
      throw new SpecRuleError(
        'WORKTREE_ERROR',
        `Refusing to delete branch "${branch}" because it is still checked out at "${checkedOutElsewhere}".`
      );
    }
    const delFlag = options.force ? '-D' : '-d';
    const brRes = spawnSync('git', ['branch', delFlag, '--', branch], {
      cwd: repoRoot,
      encoding: 'utf8'
    });
    branchDeleted = brRes.status === 0;
    if (!branchDeleted && !hasActiveChange && !options.force) {
      throw new SpecRuleError(
        'WORKTREE_ERROR',
        `Refusing to remove unmerged branch "${branch}" without --force: ${(brRes.stderr || brRes.stdout || '').trim()}`
      );
    }
  }
  const branchStillExists = Boolean(
    branch && isSafeBranchRef(branch) && localBranchExists(repoRoot, branch)
  );

  if (hasActiveChange && meta) {
    if (slice) {
      if (meta.worktreeSlices && meta.worktreeSlices[slice]) {
        if (!branchStillExists) {
          delete meta.worktreeSlices[slice];
          if (Object.keys(meta.worktreeSlices).length === 0) {
            delete meta.worktreeSlices;
          }
        } else {
          // Branch kept (unmerged without --force): retain branch record while clearing worktree path
          meta.worktreeSlices[slice] = { ...meta.worktreeSlices[slice]!, worktree: '' };
        }
      }
    } else {
      delete meta.worktree;
      if (!branchStillExists) {
        delete meta.branch;
      }
    }
    const prunedSlices = pruneDeadWorktreeSlices(repoRoot, meta.worktreeSlices);
    if (prunedSlices) {
      meta.worktreeSlices = prunedSlices;
    } else {
      delete meta.worktreeSlices;
    }
    meta.updatedAt = new Date().toISOString();
    writeFileAtomically(
      path.join(changeDir, CHANGE_META_FILE),
      YAML.stringify(meta, { indent: 2 })
    );
  }

  return {
    changeId,
    ...(slice ? { slice } : {}),
    worktreePath,
    branch,
    branchDeleted,
    removed
  };
}
