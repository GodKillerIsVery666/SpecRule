import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import YAML from 'yaml';
import type { ChangeMetadata, MergedCommitRecord, WorktreeSliceRecord } from '../../types.js';
import { writeFileAtomically } from '../atomic-fs.js';
import { SpecRuleError } from '../errors.js';
import {
  isUnderDirPrefix,
  normalizeCommitSha,
  resolveGitProjectContext,
  toProjectRelPath
} from '../git-commits.js';
import { CHANGE_META_FILE, getChangeDir, getChangesDir, isValidChangeId, toPosixPath } from '../paths.js';
import { parseGitWorktreeListPorcelain } from '../red-receipt.js';
import { matchesSimpleGlob } from '../review-planner.js';
import { readChangeMetadata } from '../validator.js';
import {
  collectMergeSnapshotFiles,
  getBranchCommittedDiffFilesStrict,
  getCurrentBranch,
  getExpectedWorktreeSiblingBase,
  getGitDirtyFilesStrict,
  getHeadSha,
  gitArgsWithLongPaths,
  isSamePathOs,
  localBranchExists,
  mergeMergedCommitLists,
  pruneDeadWorktreeSlices,
  removeWorktreeDirSafely,
  resolveGitDir,
  resolveGitTopLevel,
  WIN_LONGPATH_OR_LOCK_ERROR_RE
} from './git-ops.js';
import {
  checkChangeTouchGlobsConflict,
  checkSameChangeSliceTouchConflict,
  findTaskSliceConflicts,
  globsPotentiallyOverlap,
  isSafeBranchRef,
  isSafeWorktreeToken,
  normalizeGlob,
  parseTaskFileSlices
} from './globs-slices.js';
import { isBranchMergedIntoHead, resolveMetaWorktreePath } from './ownership.js';
import type {
  CreateWorktreeResult,
  GitWorktreeEntry,
  MergeWorktreeResult,
  WorktreeStatusResult
} from './types.js';

export function createChangeWorktree(
  projectRoot: string,
  changeId: string,
  options: {
    slice?: string;
    touchGlobs?: string[];
  } = {}
): CreateWorktreeResult {
  if (!isSafeWorktreeToken(changeId)) {
    throw new SpecRuleError(
      'WORKTREE_ERROR',
      `Invalid change ID "${changeId}" for worktree creation.`
    );
  }
  const slice = options.slice?.trim() || undefined;
  if (slice && !isSafeWorktreeToken(slice)) {
    throw new SpecRuleError(
      'WORKTREE_ERROR',
      `Invalid worktree slice name "${slice}". Use alphanumeric characters, hyphens, and underscores only (no path traversal).`
    );
  }

  const changeDir = getChangeDir(projectRoot, changeId);
  if (!fs.existsSync(changeDir)) {
    throw new SpecRuleError('CHANGE_NOT_FOUND', `Change "${changeId}" not found.`);
  }

  const repoRoot = resolveGitTopLevel(projectRoot);
  const meta = readChangeMetadata(changeDir, changeId);
  const requestedGlobs = Array.from(
    new Set((options.touchGlobs ?? []).map(normalizeGlob).filter(Boolean))
  );
  const effectiveTouchGlobs = slice
    ? requestedGlobs
    : Array.from(new Set([...(meta.touchGlobs ?? []).map(normalizeGlob), ...requestedGlobs].filter(Boolean)));

  const tasksPath = path.join(changeDir, 'tasks.md');
  if (fs.existsSync(tasksPath)) {
    const taskSliceConflicts = findTaskSliceConflicts(
      parseTaskFileSlices(fs.readFileSync(tasksPath, 'utf8'))
    );
    if (taskSliceConflicts.length > 0) {
      const detail = taskSliceConflicts.map((c) => c.reason).join('; ');
      throw new SpecRuleError(
        'WORKTREE_WRITE_SET_CONFLICT',
        `WORKTREE_WRITE_SET_CONFLICT: ${detail}`
      );
    }
  }

  const conflicts = [
    ...checkChangeTouchGlobsConflict(projectRoot, changeId, effectiveTouchGlobs),
    ...(slice ? checkSameChangeSliceTouchConflict(meta, slice, effectiveTouchGlobs) : [])
  ];
  if (conflicts.length > 0) {
    const detail = conflicts
      .map((c) => `"${c.globA}" overlaps active change "${c.otherChangeId}" ("${c.globB}")`)
      .join('; ');
    throw new SpecRuleError(
      'WORKTREE_WRITE_SET_CONFLICT',
      `WORKTREE_WRITE_SET_CONFLICT: ${detail}`
    );
  }

  const slug = slice ? `${changeId}-${slice}` : changeId;
  const branch = `specrule/${slug}`;
  const siblingBase = path.join(path.dirname(repoRoot), `${path.basename(repoRoot)}-worktrees`);
  const worktreePath = path.resolve(siblingBase, slug);

  // Verify sibling worktree path never escapes siblingBase
  const relFromBase = path.relative(siblingBase, worktreePath);
  if (relFromBase.startsWith('..') || path.isAbsolute(relFromBase)) {
    throw new SpecRuleError('WORKTREE_ERROR', `Refusing unsafe worktree path "${worktreePath}".`);
  }

  if (fs.existsSync(worktreePath)) {
    throw new SpecRuleError(
      'WORKTREE_ERROR',
      `Worktree directory already exists at "${worktreePath}". Remove it first or choose a different --slice.`
    );
  }

  const baseSha = getHeadSha(repoRoot);
  fs.mkdirSync(siblingBase, { recursive: true });
  const addRes = spawnSync(
    'git',
    gitArgsWithLongPaths(['worktree', 'add', '-b', branch, worktreePath]),
    {
      cwd: repoRoot,
      encoding: 'utf8'
    }
  );
  if (addRes.status !== 0) {
    throw new SpecRuleError(
      'WORKTREE_ERROR',
      `git worktree add failed: ${(addRes.stderr || addRes.stdout || '').trim()}`
    );
  }

  // On Windows, if the newly created linked worktree's paths actually trigger MAX_PATH (248/260)
  // under plain `git status` (note: Git for Windows falsely reports ` M <long-path>` with exit 0!)
  // and repo-local `core.longpaths` is unset, enable it repo-locally (NEVER mutating global ~/.gitconfig)
  // so subsequent user/agent `git status`/`git add`/`git commit` inside the worktree works reliably.
  if (process.platform === 'win32') {
    const localLongPaths = spawnSync('git', ['config', '--local', '--get', 'core.longpaths'], {
      cwd: repoRoot,
      encoding: 'utf8'
    });
    if (localLongPaths.status !== 0) {
      const probeStatus = spawnSync('git', ['status', '--porcelain', '-uall'], {
        cwd: worktreePath,
        encoding: 'utf8'
      });
      const probeOut = `${probeStatus.stdout ?? ''}\n${probeStatus.stderr ?? ''}`;
      const hasMaxPathRisk =
        probeStatus.status !== 0 ||
        Boolean((probeStatus.stdout ?? '').trim()) ||
        /Filename too long|ENAMETOOLONG/i.test(probeOut) ||
        (() => {
          const lsRes = spawnSync('git', ['ls-files', '-z'], { cwd: repoRoot, encoding: 'utf8' });
          if (lsRes.status !== 0) return false;
          const baseLen = path.resolve(worktreePath).length + 1;
          return (lsRes.stdout ?? '').split('\0').some((rel) => rel && baseLen + rel.length >= 248);
        })();
      if (hasMaxPathRisk) {
        spawnSync('git', ['config', '--local', 'core.longpaths', 'true'], {
          cwd: repoRoot,
          stdio: 'ignore'
        });
      }
    }
  }

  // Persist a lightweight ownership pointer inside the linked worktree's private git admin dir
  // (auto-cleaned by `git worktree remove`, zero working-tree/git-status impact) for BOTH slice
  // and primary linked worktrees so detached-HEAD & prefix-collision ownership checks are exact.
  try {
    const linkedGitDir = resolveGitDir(worktreePath);
    writeFileAtomically(
      path.join(linkedGitDir, 'specrule-slice.json'),
      `${JSON.stringify({ changeId, ...(slice ? { slice } : {}), branch, primaryRepoRoot: repoRoot, worktree: worktreePath }, null, 2)}\n`
    );
  } catch {
    // Best-effort metadata pointer
  }

  if (slice) {
    const sliceRec: WorktreeSliceRecord = {
      worktree: worktreePath,
      branch,
      ...(baseSha ? { baseSha } : {}),
      ...(effectiveTouchGlobs.length > 0 ? { touchGlobs: effectiveTouchGlobs } : {})
    };
    meta.worktreeSlices = {
      ...(meta.worktreeSlices ?? {}),
      [slice]: sliceRec
    };
  } else {
    meta.worktree = worktreePath;
    meta.branch = branch;
    if (baseSha && !meta.baseSha) meta.baseSha = baseSha;
    if (effectiveTouchGlobs.length > 0) {
      meta.touchGlobs = effectiveTouchGlobs;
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

  return {
    changeId,
    ...(slice ? { slice } : {}),
    worktreePath,
    branch,
    ...(baseSha ? { baseSha } : {}),
    touchGlobs: effectiveTouchGlobs
  };
}

export function listChangeWorktrees(
  projectRoot: string,
  options: { slice?: string; skipDirtyCheck?: boolean } = {}
): GitWorktreeEntry[] {
  const filterSlice = options.slice?.trim() || undefined;
  if (filterSlice && !isSafeWorktreeToken(filterSlice)) {
    throw new SpecRuleError(
      'WORKTREE_ERROR',
      `Invalid worktree slice name "${filterSlice}".`
    );
  }

  const repoRoot = resolveGitTopLevel(projectRoot);
  const res = spawnSync('git', ['-c', 'core.quotepath=false', 'worktree', 'list', '--porcelain'], {
    cwd: repoRoot,
    encoding: 'utf8'
  });
  if (res.status !== 0) {
    throw new SpecRuleError('WORKTREE_ERROR', `git worktree list failed: ${res.stderr.trim()}`);
  }

  const byBranch = new Map<
    string,
    { changeId: string; slice?: string; touchGlobs?: string[] }
  >();
  const changesDir = getChangesDir(projectRoot);
  if (fs.existsSync(changesDir)) {
    for (const entry of fs.readdirSync(changesDir, { withFileTypes: true })) {
      if (!entry.isDirectory() || entry.name === 'archive' || entry.name === 'abandoned') continue;
      const meta = readChangeMetadata(getChangeDir(projectRoot, entry.name), entry.name);
      if (meta.branch) {
        byBranch.set(meta.branch, { changeId: entry.name, touchGlobs: meta.touchGlobs });
      }
      if (meta.worktreeSlices) {
        for (const [sliceName, rec] of Object.entries(meta.worktreeSlices)) {
          byBranch.set(rec.branch, {
            changeId: entry.name,
            slice: sliceName,
            touchGlobs: rec.touchGlobs ?? meta.touchGlobs
          });
        }
      }
    }
  }

  const results: GitWorktreeEntry[] = [];
  let cur: GitWorktreeEntry | null = null;
  for (const rawLine of (res.stdout ?? '').split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) {
      if (cur) {
        results.push(cur);
        cur = null;
      }
      continue;
    }
    if (line.startsWith('worktree ')) {
      cur = { worktreePath: path.resolve(line.slice('worktree '.length).trim()) };
    } else if (cur && line.startsWith('HEAD ')) {
      cur.head = line.slice('HEAD '.length).trim();
    } else if (cur && line.startsWith('branch ')) {
      const ref = line.slice('branch '.length).trim();
      const shortBranch = ref.replace(/^refs\/heads\//, '');
      cur.branch = shortBranch;
      const linked = byBranch.get(shortBranch);
      if (linked) {
        cur.changeId = linked.changeId;
        if (linked.slice) cur.slice = linked.slice;
        cur.touchGlobs = linked.touchGlobs;
      }
    }
  }
  if (cur) results.push(cur);

  const filtered = filterSlice ? results.filter((wt) => wt.slice === filterSlice) : results;
  if (!options.skipDirtyCheck) {
    for (const wt of filtered) {
      if (fs.existsSync(wt.worktreePath)) {
        const dirtyRes = getGitDirtyFilesStrict(wt.worktreePath);
        wt.dirty = dirtyRes.ok ? dirtyRes.files.length > 0 : true;
      }
    }
  }
  return filtered;
}

export function getChangeWorktreeStatus(
  projectRoot: string,
  changeId: string,
  options: { slice?: string } = {}
): WorktreeStatusResult {
  const slice = options.slice?.trim() || undefined;
  if (slice && !isSafeWorktreeToken(slice)) {
    throw new SpecRuleError('WORKTREE_ERROR', `Invalid worktree slice name "${slice}".`);
  }

  const changeDir = getChangeDir(projectRoot, changeId);
  if (!fs.existsSync(changeDir)) {
    throw new SpecRuleError('CHANGE_NOT_FOUND', `Change "${changeId}" not found.`);
  }
  const meta = readChangeMetadata(changeDir, changeId);
  if (!slice && !meta.worktree && meta.worktreeSlices && Object.keys(meta.worktreeSlices).length > 0) {
    const sliceNames = Object.keys(meta.worktreeSlices).sort();
    const sliceStatuses = sliceNames.map((s) =>
      getChangeWorktreeStatus(projectRoot, changeId, { slice: s })
    );
    const aggChanged = Array.from(new Set(sliceStatuses.flatMap((s) => s.changedFiles))).sort();
    const aggTouch = Array.from(new Set(sliceStatuses.flatMap((s) => s.touchGlobs)));
    const aggOob = Array.from(new Set(sliceStatuses.flatMap((s) => s.outOfBoundsFiles))).sort();
    const tasksPath = path.join(changeDir, 'tasks.md');
    const sliceConflicts = fs.existsSync(tasksPath)
      ? findTaskSliceConflicts(parseTaskFileSlices(fs.readFileSync(tasksPath, 'utf8')))
      : [];
    const crossChangeConflicts = sliceStatuses.flatMap((s) => s.crossChangeConflicts);
    return {
      changeId,
      worktreePath: null,
      branch: null,
      exists: sliceStatuses.some((s) => s.exists),
      dirty: sliceStatuses.some((s) => s.dirty),
      changedFiles: aggChanged,
      touchGlobs: aggTouch,
      outOfBoundsFiles: aggOob,
      sliceConflicts,
      crossChangeConflicts,
      slices: sliceStatuses
    };
  }
  const sliceRec = slice ? meta.worktreeSlices?.[slice] : undefined;
  const worktreePath = slice ? (sliceRec?.worktree ?? null) : (meta.worktree ?? null);
  const branch = slice ? (sliceRec?.branch ?? null) : (meta.branch ?? null);
  const baseSha = slice ? sliceRec?.baseSha : meta.baseSha;
  const rawTouchGlobs = slice
    ? (sliceRec?.touchGlobs ?? meta.touchGlobs ?? [])
    : (meta.touchGlobs ?? []);
  const touchGlobs = rawTouchGlobs.map(normalizeGlob).filter(Boolean);
  const exists = Boolean(worktreePath && fs.existsSync(worktreePath));

  let dirty = false;
  let changedFiles: string[] = [];
  const mainBranch = getCurrentBranch(projectRoot);
  const diffBase =
    baseSha || (mainBranch && mainBranch !== 'HEAD' ? mainBranch : getHeadSha(projectRoot));

  if (exists && worktreePath) {
    const dirtyRes = getGitDirtyFilesStrict(worktreePath);
    if (!dirtyRes.ok) {
      throw new SpecRuleError(
        'WORKTREE_ERROR',
        `Failed to inspect worktree git status for "${changeId}": ${dirtyRes.error}`
      );
    }
    dirty = dirtyRes.files.length > 0;

    let committedFiles: string[] = [];
    if (diffBase) {
      const diffRes = getBranchCommittedDiffFilesStrict(worktreePath, diffBase, 'HEAD');
      if (!diffRes.ok) {
        throw new SpecRuleError(
          'WORKTREE_ERROR',
          `Failed to compute worktree diff against "${diffBase}" for "${changeId}": ${diffRes.error}`
        );
      }
      committedFiles = diffRes.files;
      if (branch && isSafeBranchRef(branch) && localBranchExists(worktreePath, branch)) {
        const branchDiff = getBranchCommittedDiffFilesStrict(worktreePath, diffBase, branch);
        if (!branchDiff.ok) {
          throw new SpecRuleError(
            'WORKTREE_ERROR',
            `Failed to compute branch diff "${branch}" against "${diffBase}" for "${changeId}": ${branchDiff.error}`
          );
        }
        committedFiles = [...committedFiles, ...branchDiff.files];
      }
    }
    changedFiles = Array.from(new Set([...dirtyRes.files, ...committedFiles])).sort();
  } else if (branch && isSafeBranchRef(branch)) {
    const repoRoot = resolveGitTopLevel(projectRoot);
    if (localBranchExists(repoRoot, branch) && diffBase) {
      const diffRes = getBranchCommittedDiffFilesStrict(repoRoot, diffBase, branch);
      if (!diffRes.ok) {
        throw new SpecRuleError(
          'WORKTREE_ERROR',
          `Failed to compute branch diff "${branch}" against "${diffBase}" for "${changeId}": ${diffRes.error}`
        );
      }
      changedFiles = diffRes.files;
    }
  }

  const gitCtx = resolveGitProjectContext(projectRoot);
  const ownChangePrefix = `specrule/changes/${changeId}/`.toLowerCase();
  const displayChangedFiles = Array.from(
    new Set(changedFiles.map((f) => toProjectRelPath(f, gitCtx.relPrefix) ?? f))
  ).sort();
  const outOfBoundsFiles =
    touchGlobs.length > 0
      ? Array.from(
          new Set(
            changedFiles
              .filter((f) => {
                const projectRel = toProjectRelPath(f, gitCtx.relPrefix);
                if (projectRel && projectRel.toLowerCase().startsWith(ownChangePrefix)) {
                  return false;
                }
                return !touchGlobs.some((glob) => {
                  const normGlob = normalizeGlob(glob);
                  if (!normGlob) return false;
                  if (projectRel !== null) {
                    return matchesSimpleGlob(projectRel, normGlob) || matchesSimpleGlob(f, normGlob);
                  }
                  // Sibling/outside-package path in Monorepo: never let leading wildcards (`**/...`, `*...`)
                  // from a subproject-scoped glob silently authorize edits outside projectRoot.
                  if (/^[*?]/.test(normGlob)) return false;
                  return matchesSimpleGlob(f, normGlob);
                });
              })
              .map((f) => toProjectRelPath(f, gitCtx.relPrefix) ?? f)
          )
        ).sort()
      : [];

  const tasksPath = path.join(changeDir, 'tasks.md');
  const sliceConflicts = fs.existsSync(tasksPath)
    ? findTaskSliceConflicts(parseTaskFileSlices(fs.readFileSync(tasksPath, 'utf8')))
    : [];
  const crossChangeConflicts = [
    ...checkChangeTouchGlobsConflict(projectRoot, changeId, touchGlobs),
    ...(slice ? checkSameChangeSliceTouchConflict(meta, slice, touchGlobs) : [])
  ];

  return {
    changeId,
    ...(slice ? { slice } : {}),
    worktreePath,
    branch,
    exists,
    dirty,
    changedFiles: displayChangedFiles,
    touchGlobs,
    outOfBoundsFiles,
    sliceConflicts,
    crossChangeConflicts
  };
}

export function mergeChangeWorktree(
  projectRoot: string,
  changeId: string,
  options: { slice?: string; clean?: boolean } = {}
): MergeWorktreeResult {
  const slice = options.slice?.trim() || undefined;
  const repoRoot = resolveGitTopLevel(projectRoot);
  const status = getChangeWorktreeStatus(projectRoot, changeId, { slice });
  if (!status.branch) {
    throw new SpecRuleError(
      'WORKTREE_ERROR',
      slice
        ? `Change "${changeId}" slice "${slice}" has no recorded worktree branch to merge.`
        : `Change "${changeId}" has no recorded worktree branch to merge.`
    );
  }
  if (!isSafeBranchRef(status.branch)) {
    throw new SpecRuleError(
      'WORKTREE_ERROR',
      `Refusing unsafe worktree branch name "${status.branch}".`
    );
  }
  if (status.exists && status.dirty) {
    throw new SpecRuleError(
      'WORKTREE_ERROR',
      `Worktree for "${changeId}" (${status.worktreePath}) has uncommitted changes. Commit or stash them before merging.`
    );
  }
  if (status.outOfBoundsFiles.length > 0) {
    throw new SpecRuleError(
      'WORKTREE_WRITE_SET_CONFLICT',
      `WORKTREE_WRITE_SET_CONFLICT: Worktree "${changeId}" modified file(s) outside declared touchGlobs: ${status.outOfBoundsFiles.join(', ')}`
    );
  }

  // Primary worktree safety pre-checks (never destroy an in-progress user merge or dirty state)
  const gitDir = resolveGitDir(repoRoot);
  const mergeHeadPath = path.join(gitDir, 'MERGE_HEAD');
  if (fs.existsSync(mergeHeadPath)) {
    throw new SpecRuleError(
      'WORKTREE_ERROR',
      'Primary worktree already has an in-progress merge (MERGE_HEAD exists). Resolve or abort it before merging a SpecRule worktree.'
    );
  }
  if (getCurrentBranch(repoRoot) === 'HEAD') {
    throw new SpecRuleError(
      'WORKTREE_ERROR',
      'Primary worktree is in detached HEAD state. Check out a target branch before merging.'
    );
  }
  const primaryDirty = getGitDirtyFilesStrict(repoRoot);
  if (!primaryDirty.ok) {
    throw new SpecRuleError(
      'WORKTREE_ERROR',
      `Failed to inspect primary worktree status: ${primaryDirty.error}`
    );
  }
  const gitCtx = resolveGitProjectContext(projectRoot);
  const specrulePrefix = gitCtx.relPrefix ? `${gitCtx.relPrefix}specrule/` : 'specrule/';
  const blockingPrimaryDirty = primaryDirty.files.filter(
    (f) => !isUnderDirPrefix(f, specrulePrefix)
  );
  if (blockingPrimaryDirty.length > 0) {
    const sampleFile = blockingPrimaryDirty[0]!;
    const quotedSample = /[\s"'`$]/.test(sampleFile)
      ? `"${sampleFile.replace(/"/g, '\\"')}"`
      : sampleFile;
    throw new SpecRuleError(
      'WORKTREE_ERROR',
      `Primary worktree has uncommitted changes (${blockingPrimaryDirty.slice(0, 5).join(', ')}). Commit them or stash tracked files via \`git stash push -- ${quotedSample}\` before merging (avoid \`git stash -u\`, which also stashes specrule/ metadata).`
    );
  }

  const changeDir = getChangeDir(projectRoot, changeId);
  const preMergeMeta = readChangeMetadata(changeDir, changeId);
  const preMergeSha = getHeadSha(repoRoot);

  const alreadyMergedIntoHead = isBranchMergedIntoHead(repoRoot, status.branch);
  if (!alreadyMergedIntoHead) {
    const mergeMsg = slice
      ? `Merge specrule change ${changeId} (slice ${slice})`
      : `Merge specrule change ${changeId}`;
    const mergeRes = spawnSync(
      'git',
      gitArgsWithLongPaths(['merge', '--no-ff', status.branch, '-m', mergeMsg]),
      {
        cwd: repoRoot,
        encoding: 'utf8'
      }
    );
    if (mergeRes.status !== 0) {
      // Only abort if THIS merge call created MERGE_HEAD
      if (fs.existsSync(mergeHeadPath)) {
        spawnSync('git', gitArgsWithLongPaths(['merge', '--abort']), {
          cwd: repoRoot,
          stdio: 'ignore'
        });
      }
      throw new SpecRuleError(
        'WORKTREE_ERROR',
        `Merge conflict while merging "${status.branch}" into current branch (aborted cleanly to keep primary worktree safe): ${(mergeRes.stderr || mergeRes.stdout || '').trim()}`
      );
    }
  }

  const postMergeSha = getHeadSha(repoRoot);
  const now = new Date().toISOString();
  const snapshotFiles =
    preMergeSha && postMergeSha && preMergeSha !== postMergeSha
      ? collectMergeSnapshotFiles(repoRoot, preMergeSha, postMergeSha)
      : [];
  const newMergedCommit: MergedCommitRecord | undefined =
    preMergeSha && postMergeSha && preMergeSha !== postMergeSha
      ? {
          baseSha: normalizeCommitSha(preMergeSha),
          mergeSha: normalizeCommitSha(postMergeSha),
          branch: status.branch,
          ...(slice ? { slice } : {}),
          mergedAt: now,
          ...(snapshotFiles.length > 0 ? { files: snapshotFiles } : {})
        }
      : undefined;

  let cleaned = false;
  if (options.clean) {
    if (status.worktreePath && fs.existsSync(status.worktreePath)) {
      const rmOutcome = removeWorktreeDirSafely(repoRoot, projectRoot, status.worktreePath, {
        force: false
      });
      if (!rmOutcome.ok) {
        // Persist completed merge commit on top of authoritative preMergeMeta before throwing
        const errMeta: ChangeMetadata = {
          ...preMergeMeta,
          mergedCommits: mergeMergedCommitLists(preMergeMeta.mergedCommits, undefined, newMergedCommit),
          updatedAt: now
        };
        writeFileAtomically(
          path.join(changeDir, CHANGE_META_FILE),
          YAML.stringify(errMeta, { indent: 2 })
        );
        const retryCmd = `specrule worktree merge ${changeId}${slice ? ` --slice ${slice}` : ''} --clean`;
        throw new SpecRuleError(
          'WORKTREE_ERROR',
          `Merged "${status.branch}", but failed to remove worktree "${status.worktreePath}": ${rmOutcome.error}. Re-run \`${retryCmd}\` or \`specrule worktree remove ${changeId}${slice ? ` --slice ${slice}` : ''}\` to finish cleanup.`
        );
      }
      cleaned = true;
    } else if (status.worktreePath && !fs.existsSync(status.worktreePath)) {
      spawnSync('git', gitArgsWithLongPaths(['worktree', 'prune']), {
        cwd: repoRoot,
        stdio: 'ignore'
      });
      cleaned = true;
    }
    if (localBranchExists(repoRoot, status.branch)) {
      spawnSync('git', ['branch', '-d', '--', status.branch], { cwd: repoRoot, stdio: 'ignore' });
    }
  }

  // Reconcile metadata using authoritative primary-branch `preMergeMeta` as base so an outdated or
  // missing `.specrule.yaml` inside the merged worktree branch can never clobber review/probe/verified state.
  let postMergeMeta: ChangeMetadata | null = null;
  try {
    if (fs.existsSync(path.join(changeDir, CHANGE_META_FILE))) {
      postMergeMeta = readChangeMetadata(changeDir, changeId);
    }
  } catch {
    postMergeMeta = null;
  }

  const reconciledMeta: ChangeMetadata = {
    ...preMergeMeta,
    mergedCommits: mergeMergedCommitLists(
      preMergeMeta.mergedCommits,
      postMergeMeta?.mergedCommits,
      newMergedCommit
    )
  };
  if (postMergeMeta?.redEvidence) {
    if (
      !reconciledMeta.redEvidence ||
      postMergeMeta.redEvidence.recordedAt > reconciledMeta.redEvidence.recordedAt
    ) {
      reconciledMeta.redEvidence = postMergeMeta.redEvidence;
    }
  }
  const mergedTouchGlobs = Array.from(
    new Set([...(preMergeMeta.touchGlobs ?? []), ...(postMergeMeta?.touchGlobs ?? [])])
  );
  if (mergedTouchGlobs.length > 0) {
    reconciledMeta.touchGlobs = mergedTouchGlobs;
  }

  const combinedSlices: Record<string, WorktreeSliceRecord> = {
    ...(postMergeMeta?.worktreeSlices ?? {}),
    ...(preMergeMeta.worktreeSlices ?? {})
  };
  if (options.clean && slice) {
    delete combinedSlices[slice];
  }
  const prunedSlices = pruneDeadWorktreeSlices(repoRoot, combinedSlices);
  if (prunedSlices) {
    reconciledMeta.worktreeSlices = prunedSlices;
  } else {
    delete reconciledMeta.worktreeSlices;
  }

  if (options.clean && !slice) {
    delete reconciledMeta.worktree;
    delete reconciledMeta.branch;
  }
  reconciledMeta.updatedAt = now;
  writeFileAtomically(
    path.join(changeDir, CHANGE_META_FILE),
    YAML.stringify(reconciledMeta, { indent: 2 })
  );

  return {
    changeId,
    ...(slice ? { slice } : {}),
    branch: status.branch,
    merged: true,
    cleaned
  };
}
