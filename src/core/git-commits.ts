// Thin backward-compatible facade re-exporting git-commits core and baseline anchor modules (zero cycles).
export {
  checkGitAncestor,
  GIT_EMPTY_TREE_SHA,
  inspectMergedCommits,
  isUnderDirPrefix,
  isValidCommitSha,
  MAX_MERGED_COMMIT_FILES,
  MAX_MERGED_COMMITS,
  normalizeCommitSha,
  parseGitDiffNameStatusZ,
  parseGitStatusPorcelainZ,
  resolveGitProjectContext,
  resolveGitRevSha,
  resolveMergedCommitDirectGaps,
  resolvePostMergeDirectDiffRange,
  resolveValidMergedCommits,
  toProjectRelPath,
  type AncestorCheckStatus,
  type GitDiffNameStatusEntry,
  type GitProjectContext,
  type GitStatusEntry,
  type MergedCommitDirectGapRanges,
  type ResolvedMergedCommitsResult
} from './git-commits-core.js';
export {
  captureChangeBaselineAnchor,
  deleteChangeBaselineAnchor,
  getAnchorRefName,
  reanchorChangeBaseline,
  resolveChangeBaselineDiffRange,
  resolveVerifiedBaselineDiffRange,
  type ReanchorBaselineResult,
  type ResolvedBaselineDiffRange
} from './git-commits-anchor.js';
