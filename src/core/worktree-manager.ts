// Thin backward-compatible facade over modularized `src/core/worktree-manager/*` submodules.
export type {
  ActiveWorktreeInspection,
  ChangeTouchConflict,
  CreateWorktreeResult,
  GitWorktreeEntry,
  MergeWorktreeResult,
  RemoveWorktreeResult,
  TaskFileSlice,
  WorktreeStatusResult,
  WriteSetSliceConflict
} from './worktree-manager/types.js';
export {
  checkChangeTouchGlobsConflict,
  findTaskSliceConflicts,
  globsPotentiallyOverlap,
  isSafeBranchRef,
  isSafeWorktreeToken,
  normalizeGlob,
  parseTaskFileSlices
} from './worktree-manager/globs-slices.js';
export { pruneDeadWorktreeSlices } from './worktree-manager/git-ops.js';
export { isCurrentProjectInsideChangeWorktree } from './worktree-manager/ownership.js';
export {
  createChangeWorktree,
  getChangeWorktreeStatus,
  listChangeWorktrees,
  mergeChangeWorktree
} from './worktree-manager/lifecycle.js';
export {
  inspectChangeActiveWorktrees,
  removeChangeWorktree
} from './worktree-manager/cleanup.js';
