// Thin backward-compatible facade over modularized `src/core/change-manager/*` submodules.
export type {
  AbandonChangeResult,
  AbandonCleanedWorktreeRecord,
  ArchiveChangeOptions,
  ArchiveChangeResult,
  CreateChangeOptions,
  CreateChangeResult,
  LivingSpecSummary,
  MigrateOpenSpecResult,
  RecordReviewOptions,
  RecordReviewResult,
  RefreshReviewResult,
  SyncChangeSpecsOptions,
  SyncChangeSpecsResult,
  UpgradeModeResult
} from './change-manager/types.js';
export { DEFAULT_STALE_CHANGE_DAYS, getChangeStaleDays } from './validator.js';
export { isBlockingDeferItem } from './change-manager/defer-policy.js';
export {
  abandonChange,
  createChange,
  findArchivedChangeDir,
  getChangeSummary,
  listActiveChangeIds,
  listArchivedChangeIds,
  listLivingSpecs
} from './change-manager/lifecycle.js';
export { recordChangeReview } from './change-manager/review-record.js';
export { refreshReviewAfterImportantFix } from './change-manager/review-refresh.js';
export {
  migrateFromOpenSpec,
  upgradeChangeMode
} from './change-manager/migration.js';
export {
  archiveChange,
  syncChangeSpecs
} from './change-manager/archive-sync.js';
