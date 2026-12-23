export {
  SPEC_INDEX_FILE,
  type ActiveChangeOverlap,
  type AuditedContractMigration,
  type AuditedContractRetirement,
  type ContractTestBaseline,
  type LivingContractIntegrityResult,
  type LivingContractViolation,
  type MatchedSpecContext,
  type SpecContextQueryResult,
  type SpecDecisionEntry,
  type SpecIndexEntry,
  type SpecIndexFile,
  type UpdateSpecIndexOptions
} from './spec-index/types.js';
export { getSpecIndexPath, loadSpecIndex } from './spec-index/helpers.js';
export { validateChangeContractDirectives } from './spec-index/contract-directives.js';
export { syncExternalStoresIntoSpecIndex, updateSpecIndex } from './spec-index/store-sync.js';
export {
  checkLivingContractIntegrity,
  findUncoveredSpecWarnings,
  querySpecContext,
  renderTopInvariantsBanner
} from './spec-index/context-and-integrity.js';
export {
  checkForbidGuardrails,
  collectActiveGuardrailSummaries,
  formatActiveGuardrailsBannerLine,
  formatActiveGuardrailsContextLines,
  isSafeGuardrailRegex,
  type ActiveGuardrailSummary,
  type ForbidGuardrailResult,
  type ForbidGuardrailViolation,
  type GuardrailViolationCode
} from './spec-guardrails.js';
