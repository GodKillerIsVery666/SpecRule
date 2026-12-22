// Thin backward-compatible facade over modularized `src/core/red-receipt/*` submodules.
export {
  MAX_BARE_SIBLING_WORKTREES,
  RED_RECEIPT_FILE,
  type GitWorktreeListEntry,
  type MissingEsmExportMatch,
  type RedReceipt,
  type RedTestFileSnapshot,
  type RedVerificationCheck,
  type TestBlockSnapshot
} from './red-receipt/types.js';
export {
  getAllLanguageDrivers,
  getLanguageDriverByExt,
  getLanguageDriverById,
  LANGUAGE_DRIVERS,
  type AutoProbeCapability,
  type LanguageDriver,
  type LanguageId,
  type RedCommandSpecializationContext,
  type RedCommandSpecializationResult,
  type RedDriverAttemptResult,
  type RedSpecializationCapability
} from './red-receipt/language-drivers.js';
export { computeProductionTokenFingerprint } from './red-receipt/fingerprint.js';
export {
  countAssertionsInTestContent,
  extractAssertionTokens,
  SHARED_MULTI_LANG_ASSERT_PATTERN_SOURCE
} from './red-receipt/assertion-scan.js';
export {
  extractTestBlocks,
  isStrictAppendOnlyBlockConserved
} from './red-receipt/block-extract.js';
export { classifyRedOutput } from './red-receipt/output-classifier.js';
export {
  extractExplicitTestFilesFromCommand,
  resolvePythonUnittestDottedTestFile
} from './red-receipt/test-discovery.js';
export {
  findRegisteredSliceWorktreeMatchForRed,
  parseGitWorktreeListPorcelain
} from './red-receipt/slice-guard.js';
export {
  diagnoseTrustedBaseRedSpecialization,
  isExternalVitestNodeModulesBlocked,
  isSafeTargetedRedTestCommand,
  parseSafeTargetedRedCommand,
  parseTrustedBaseRedSpecialization,
  type RedSpecializationDiagnostic
} from './red-receipt/command-policy.js';
export {
  loadRedReceipt,
  recordRedReceipt,
  verifyRedReceiptAtGreen,
  verifyRedReceiptConservation
} from './red-receipt/conservation.js';
