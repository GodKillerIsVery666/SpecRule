import type { MergedCommitRecord } from '../../types.js';

export const SAFE_TOKEN_REGEX = /^[a-z0-9][a-z0-9_-]{0,48}$/i;

export interface TaskFileSlice {
  line: number;
  text: string;
  done: boolean;
  files: string[];
}

export interface WriteSetSliceConflict {
  lineA: number;
  lineB: number;
  fileA: string;
  fileB: string;
  reason: string;
}

export interface ChangeTouchConflict {
  otherChangeId: string;
  globA: string;
  globB: string;
}

export interface GitWorktreeEntry {
  worktreePath: string;
  head?: string;
  branch?: string;
  changeId?: string;
  slice?: string;
  touchGlobs?: string[];
  dirty?: boolean;
}

export interface CreateWorktreeResult {
  changeId: string;
  slice?: string;
  worktreePath: string;
  branch: string;
  baseSha?: string;
  touchGlobs: string[];
}

export interface WorktreeStatusResult {
  changeId: string;
  slice?: string;
  worktreePath: string | null;
  branch: string | null;
  exists: boolean;
  dirty: boolean;
  changedFiles: string[];
  touchGlobs: string[];
  outOfBoundsFiles: string[];
  sliceConflicts: WriteSetSliceConflict[];
  crossChangeConflicts: ChangeTouchConflict[];
  slices?: WorktreeStatusResult[];
}

export interface MergeWorktreeResult {
  changeId: string;
  slice?: string;
  branch: string;
  merged: boolean;
  cleaned: boolean;
}

export interface RemoveWorktreeResult {
  changeId: string;
  slice?: string;
  worktreePath: string | null;
  branch?: string | null;
  branchDeleted?: boolean;
  removed: boolean;
  removedSlices?: string[];
}

export interface ActiveWorktreeInspection {
  slice?: string;
  worktreePath: string | null;
  branch: string | null;
  dirExists: boolean;
  branchExists: boolean;
  dirty: boolean;
  dirtyCount: number;
  unmerged: boolean;
  headSha?: string;
  isCurrentCwd: boolean;
}
