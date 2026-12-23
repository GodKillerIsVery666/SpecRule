// Thin backward-compatible facade re-exporting modularized validator drivers.
export {
  DEFAULT_STALE_CHANGE_DAYS,
  getChangeStaleDays,
  listDeltaSpecCapabilities,
  readChangeMetadata,
  type CrossChangeConflict,
  type CrossChangeConflictIndex,
  type ValidateOptions
} from './validator/metadata.js';
export {
  auditCompetingPlanDirs,
  buildCrossChangeConflictIndex,
  findCrossChangeConflicts
} from './validator/conflicts.js';
export {
  validateAll,
  validateChange,
  validateLivingSpec
} from './validator/change-validator.js';
